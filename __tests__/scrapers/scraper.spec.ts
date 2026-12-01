import { Page, PageTraverseScraper } from '../../src/scrapers/page-traverse-scraper';
import { Table, TableScraper } from '../../src/scrapers/table-scraper';
import { html } from '../test-data/offline-sites/webscraper.io-tables';
import { Scrapeable } from '../../src/scrapers/traverse-scraper';
import { scrapeAndCollect } from '../../src/scrapers/collector';
import { Scraper, setMaxRequestsPerSecond } from '../../src/scrapers/scraper';
import { expectedTables } from '../test-data/test-tables';
import { Person } from '../test-data/Person';
import fetchMock from "jest-fetch-mock";
import { jest } from '@jest/globals';

class PageWithTables<T> implements Scrapeable {
  public childUrls: Set<string> = new Set();

  constructor(
    public url: string,
    public page: Page,
    public tables: Table<T>[] = []
  ) { }
}

class Simple implements Scrapeable {
  public childUrls: Set<string> = new Set();

  constructor(
    public content: string = 'test'
  ) { }
}

describe('Scraper', () => {
  beforeEach(() => {
    fetchMock.resetMocks();
  });

  it('can provide a scraper callback directly', async () => {
    const baseUrl = 'https://webscraper.io/test-sites/tables';

    fetchMock.mockResponseOnce(html, {
      url: baseUrl,
    });

    // Combines the functionality of TableScraper and PageTraverseScraper
    const scraper = new Scraper<PageWithTables<Person>>(baseUrl, async (response: Response, html: string) => {
      const tableScraperCallback = new TableScraper<Person>(baseUrl, () => new Person()).getScrapeCallback();
      const pageScraperCallback = new PageTraverseScraper(baseUrl).getScrapeCallback();

      const tables = await tableScraperCallback(response, html);
      const pages = await pageScraperCallback(response, html);

      return pages.map(page => new PageWithTables<Person>(baseUrl, page, tables));
    });

    const results = await scrapeAndCollect(scraper);

    expect(results.length).toBe(1);
    expect(results[0].tables).toEqual(expectedTables);

    // Check the page heading is scraped correctly
    expect(results[0].page.title).toBe('Web Scraper Test Sites');
  });

  it('should retry on failure', async () => {
    const baseUrl = 'https://test.example';
    const html = '<html><body><h1>Test</h1></body></html>';

    // Simply try 3 times in total with an exponential backoff delay between each attempt starting with 100ms
    fetchMock.mockResponses(
      (req) => Promise.reject(new Error('Failed to fetch')),
      (req) => Promise.reject(new Error('Failed to fetch')),
      (req) => Promise.resolve({
        body: html,
        status: 200,
      })
    );

    const scraper = new Scraper<Simple>(baseUrl, (response: Response, html: string) => [new Simple(html)]);
    scraper.setRetryOptions({
      retries: 2,
      retryDelay: function(attempt, error, response) {
        return Math.pow(2, attempt) * 100;
      }
    });
    const results = await scrapeAndCollect(scraper);

    expect(results.length).toBe(1);
    expect(results[0].content).toBe(html);
  });

  it('should throw if we fail to fetch the page', async () => {
    const baseUrl = 'https://test.example';
    const error = new Error('Failed to fetch');

    fetchMock.mockReject(error);

    const scraper = new Scraper<Simple>(baseUrl, (response: Response, html: string) => [new Simple(html)]);
    scraper.setRetryOptions({ retries: 0 });

    await expect(scrapeAndCollect(scraper)).rejects.toThrow(`Error fetching ${baseUrl}: ${error}`);
  });

  it('should retry when rate limited', async () => {
    const baseUrl = 'https://test.example';
    const html = '<html><body><h1>Test</h1></body></html>';

    fetchMock.mockResponses(
      ['Too many requests', { status: 429 }],
      ['Service unavailable', { status: 503 }],
      [html, { status: 200 }],
    );

    const scraper = new Scraper<Simple>(baseUrl, (response: Response, html: string) => [new Simple(html)]);
    scraper.setRetryOptions({ retries: 2, retryDelay: 10 });
    const results = await scrapeAndCollect(scraper);

    expect(fetchMock.mock.calls.length).toBe(3);
    expect(results.length).toBe(1);
    expect(results[0].content).toBe(html);
  });

  it('should emit the raw content it fetched', async () => {
    const baseUrl = 'https://test.example';

    fetchMock.mockResponseOnce('raw content');

    const scraper = new Scraper<Simple>(baseUrl, (_, html) => [new Simple(html)]);
    const fetched = jest.fn();
    scraper.on('fetched', fetched);

    await scraper.scrape();

    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched.mock.calls[0][0]).toBe(baseUrl);
    expect(fetched.mock.calls[0][2]).toBe('raw content');
  });

  it('should throw instead of scraping an error response', async () => {
    const baseUrl = 'https://test.example';

    fetchMock.mockResponse('Too many requests', { status: 429 });

    const callback = jest.fn((response: Response, html: string) => [new Simple(html)]);
    const scraper = new Scraper<Simple>(baseUrl, callback);
    scraper.setRetryOptions({ retries: 1, retryDelay: 10 });

    await expect(scrapeAndCollect(scraper)).rejects.toThrow(`Error fetching ${baseUrl}: HTTP 429`);
    expect(callback).not.toHaveBeenCalled();
  });

  it('should throw on a non-retryable error status without retrying', async () => {
    const baseUrl = 'https://test.example';

    fetchMock.mockResponse('Not found', { status: 404 });

    const scraper = new Scraper<Simple>(baseUrl, (response: Response, html: string) => [new Simple(html)]);
    scraper.setRetryOptions({ retryDelay: 10 });

    await expect(scrapeAndCollect(scraper)).rejects.toThrow(`Error fetching ${baseUrl}: HTTP 404`);
    expect(fetchMock.mock.calls.length).toBe(1);
  });

  it('should space requests out when a rate limit is set', async () => {
    fetchMock.mockResponse('ok');
    setMaxRequestsPerSecond(20); // 50ms apart

    try {
      const start = Date.now();
      const scrapers = [1, 2, 3, 4, 5].map(i => new Scraper<Simple>(`https://test.example/${i}`, (_, html) => [new Simple(html)]));
      await Promise.all(scrapers.map(scraper => scraper.scrape()));

      // The first request goes immediately, the other 4 wait 50ms each
      expect(Date.now() - start).toBeGreaterThanOrEqual(190);
    } finally {
      setMaxRequestsPerSecond(null);
    }
  });
});
