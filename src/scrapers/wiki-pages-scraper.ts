import { WikiPage, WikiPageMarkupScraper } from './wiki-page-markup-scraper.js';
import { WikiPageIndexObject } from './wiki-page-list-scraper.js';
import { WikiPageCache } from './wiki-page-cache.js';
import { RetryOptions } from './scraper.js';

export type ScrapeWikiPagesOptions = {
  baseUrl: string;
  pageIndexes: WikiPageIndexObject[];
  /** Pages in this cache at the same updateCount are parsed from it instead of fetched */
  cache?: WikiPageCache;
  retryOptions?: RetryOptions;
  /** How many pages to fetch at the same time */
  concurrency?: number;
  /** Called for every page that yielded results, with the page's position in the page list */
  onPages: (address: string, pages: WikiPage[], index: number) => void;
};

export type ScrapeWikiPagesResult = {
  /** The markup of every page that was scraped, to use as the cache next time */
  cache: WikiPageCache;
  cachedCount: number;
  fetchedCount: number;
  failures: unknown[];
};

/**
 * Scrapes the markup of all given pages, only fetching those that aren't in the cache at their current updateCount.
 */
export async function scrapeWikiPages(options: ScrapeWikiPagesOptions): Promise<ScrapeWikiPagesResult> {
  const { baseUrl, pageIndexes, cache, retryOptions, onPages } = options;
  const concurrency = options.concurrency ?? 20;
  const newCache = new WikiPageCache(baseUrl);
  const failures: unknown[] = [];
  let cachedCount = 0;
  let fetchedCount = 0;

  let queue: Promise<void>[] = [];

  const flushQueue = async () => {
    for (const result of await Promise.allSettled(queue)) {
      if (result.status === 'rejected')
        failures.push(result.reason);
    }

    queue = [];
  };

  for (const [index, pageIndex] of pageIndexes.entries()) {
    const { address, updateCount } = pageIndex;
    const scraper = new WikiPageMarkupScraper(`${baseUrl}/${address}?format=text`);
    const cached = cache?.get(address, updateCount);

    if (cached) {
      try {
        const pages = scraper.parse(cached.url, cached.markup);
        newCache.set(address, cached);
        cachedCount++;

        if (pages.length > 0)
          onPages(address, pages, index);
      } catch (e) {
        failures.push(e);
      }

      continue;
    }

    if (retryOptions)
      scraper.setRetryOptions(retryOptions);

    let fetched: { url: string, markup: string } | undefined;

    scraper.on('fetched', (url, response, content) => {
      fetched = { url: response.url || url, markup: content };
    });

    scraper.on('scraped', (url, pages) => {
      newCache.set(address, { updateCount, ...fetched! });
      fetchedCount++;

      if (pages.length > 0)
        onPages(address, pages, index);
    });

    queue.push(scraper.scrape());

    if (queue.length >= concurrency)
      await flushQueue();
  }

  await flushQueue();

  return { cache: newCache, cachedCount, fetchedCount, failures };
}
