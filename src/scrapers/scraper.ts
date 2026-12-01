import { TypedEventEmitter } from '../utils/typed-event-emitter.js';
import type { RequestInitWithRetry } from 'fetch-retry';
import fetchRetry from 'fetch-retry';

let minRequestIntervalMs = 0;
let nextRequestSlot = 0;

/**
 * Limits how many requests all scrapers combined may start per second. The
 * Garry's Mod wiki answers with 429 Too Many Requests above 10 per second.
 * Pass null (the default) to disable the limit.
 */
export function setMaxRequestsPerSecond(requestsPerSecond: number | null): void {
  minRequestIntervalMs = requestsPerSecond ? 1000 / requestsPerSecond : 0;
  nextRequestSlot = 0;
}

async function waitForRequestSlot(): Promise<void> {
  if (minRequestIntervalMs <= 0)
    return;

  const now = Date.now();
  const slot = Math.max(now, nextRequestSlot);
  nextRequestSlot = slot + minRequestIntervalMs;

  if (slot > now)
    await new Promise(resolve => setTimeout(resolve, slot - now));
}

// Every attempt (including retries) waits for a slot, so retries don't burst past the limit either
const rateLimitedFetch: typeof global.fetch = async (input, init) => {
  await waitForRequestSlot();
  return global.fetch(input, init);
};

const fetch = fetchRetry(rateLimitedFetch);

export type RetryOptions = RequestInitWithRetry<typeof global.fetch>;

/**
 * Statuses that mean "try again later" rather than "this page is broken".
 */
export const retryableStatuses = [408, 425, 429, 500, 502, 503, 504];

const defaultRetryOptions: RetryOptions = {
  retries: 5,
  retryDelay: (attempt) => Math.pow(2, attempt) * 1000, // 1s, 2s, 4s, 8s, 16s
  retryOn: retryableStatuses,
};

export type ScrapeCallback<T> = (response: Response, content: string) => T[] | Promise<T[]>;

export type ScrapeResult = object;

export type ScraperEvents<T> = {
  beforescrape: [url: string];
  fetched: [url: string, response: Response, content: string];
  scraped: [url: string, results: T[]];
}

export class Scraper<T extends ScrapeResult> extends TypedEventEmitter<ScraperEvents<T>> {
  protected retryOptions: RetryOptions = { ...defaultRetryOptions };

  constructor(
    protected readonly baseUrl: string,
    protected readonly scrapeCallback?: ScrapeCallback<T>
  ) {
    super();
  }

  public getScrapeCallback(): ScrapeCallback<T> {
    return this.scrapeCallback || ((_: Response, __: string): T[] => []);
  }

  public setRetryOptions(options: RetryOptions): void {
    this.retryOptions = { ...defaultRetryOptions, ...options };
  }

  /**
   * Scrapes the base url and has the callback process the response
   */
  public async scrape(): Promise<void> {
    const callback = this.getScrapeCallback();

    await this.visitOne(this.baseUrl, callback);
  }

  public async visitOne(url: string, callback?: ScrapeCallback<T>): Promise<T[]> {
    if (!callback)
      callback = this.getScrapeCallback();

    if (!!process.env.VERBOSE_LOGGING)
      console.debug(`Scraping ${url}...`);

    this.emit('beforescrape', url);

    // Failures throw instead of yielding no results: an error page (e.g: a 429 rate limit
    // message) parsed as content silently drops pages from the output.
    let response;

    try {
      response = await fetch(url, this.retryOptions);
    } catch (e) {
      throw new Error(`Error fetching ${url}: ${e}`);
    }

    if (!response.ok)
      throw new Error(`Error fetching ${url}: HTTP ${response.status} ${response.statusText}`.trimEnd());

    const content = await response.text();

    this.emit('fetched', url, response, content);

    const scrapedResults = await callback(response, content);

    this.emit('scraped', url, scrapedResults);

    return scrapedResults;
  }
}
