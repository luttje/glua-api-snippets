import { markup as libraryFunctionMarkup, json as libraryFunctionJson } from '../test-data/offline-sites/gmod-wiki/library-function-ai-getscheduleid';
import { markup as hookMarkup, json as hookJson } from '../test-data/offline-sites/gmod-wiki/hook-player-initial-spawn';
import { scrapeWikiPages } from '../../src/scrapers/wiki-pages-scraper';
import { WikiPageCache } from '../../src/scrapers/wiki-page-cache';
import { WikiPage } from '../../src/scrapers/wiki-page-markup-scraper';
import fetchMock from 'jest-fetch-mock';

const baseUrl = 'https://wiki.facepunch.com/gmod';
const libraryAddress = 'ai.GetScheduleID';
const hookAddress = 'GM:PlayerInitialSpawn';

function urlOf(address: string) {
  return `${baseUrl}/${address}?format=text`;
}

function collector() {
  const collected: { address: string, pages: WikiPage[], index: number }[] = [];
  const onPages = (address: string, pages: WikiPage[], index: number) => collected.push({ address, pages, index });

  return { collected, onPages };
}

describe('scrapeWikiPages', () => {
  beforeEach(() => {
    fetchMock.resetMocks();
    fetchMock.mockResponse(async (request) => {
      if (request.url === urlOf(libraryAddress))
        return { body: libraryFunctionMarkup, url: request.url };
      if (request.url === urlOf(hookAddress))
        return { body: hookMarkup, url: request.url };

      return { status: 404, body: 'Not found' };
    });
  });

  it('should fetch pages that are not cached and cache them', async () => {
    const { collected, onPages } = collector();

    const result = await scrapeWikiPages({
      baseUrl,
      pageIndexes: [
        { address: libraryAddress, updateCount: 2, viewCount: 0 },
        { address: hookAddress, updateCount: 5, viewCount: 0 },
      ],
      onPages,
    });

    expect(result.failures).toEqual([]);
    expect(result.fetchedCount).toBe(2);
    expect(result.cachedCount).toBe(0);
    expect(fetchMock.mock.calls.length).toBe(2);
    expect(collected.find(x => x.address === libraryAddress)).toEqual({ address: libraryAddress, pages: [libraryFunctionJson], index: 0 });
    expect(collected.find(x => x.address === hookAddress)).toEqual({ address: hookAddress, pages: [hookJson], index: 1 });
    expect(result.cache.get(libraryAddress, 2)).toEqual({ updateCount: 2, url: urlOf(libraryAddress), markup: libraryFunctionMarkup });
    expect(result.cache.get(hookAddress, 5)?.markup).toBe(hookMarkup);
  });

  it('should parse unchanged pages from the cache without fetching them', async () => {
    const cache = new WikiPageCache(baseUrl);
    cache.set(libraryAddress, { updateCount: 2, url: urlOf(libraryAddress), markup: libraryFunctionMarkup });
    const { collected, onPages } = collector();

    const result = await scrapeWikiPages({
      baseUrl,
      pageIndexes: [{ address: libraryAddress, updateCount: 2, viewCount: 0 }],
      cache,
      onPages,
    });

    expect(fetchMock.mock.calls.length).toBe(0);
    expect(result.cachedCount).toBe(1);
    expect(result.fetchedCount).toBe(0);
    expect(collected).toEqual([{ address: libraryAddress, pages: [libraryFunctionJson], index: 0 }]);
    expect(result.cache.get(libraryAddress, 2)).toBeDefined();
  });

  it('should refetch pages whose updateCount changed', async () => {
    const cache = new WikiPageCache(baseUrl);
    cache.set(libraryAddress, { updateCount: 1, url: urlOf(libraryAddress), markup: 'outdated' });
    const { onPages } = collector();

    const result = await scrapeWikiPages({
      baseUrl,
      pageIndexes: [{ address: libraryAddress, updateCount: 2, viewCount: 0 }],
      cache,
      onPages,
    });

    expect(fetchMock.mock.calls.length).toBe(1);
    expect(result.fetchedCount).toBe(1);
    expect(result.cache.get(libraryAddress, 1)).toBeUndefined();
    expect(result.cache.get(libraryAddress, 2)?.markup).toBe(libraryFunctionMarkup);
  });

  it('should drop pages that are no longer in the page list', async () => {
    const cache = new WikiPageCache(baseUrl);
    cache.set(libraryAddress, { updateCount: 2, url: urlOf(libraryAddress), markup: libraryFunctionMarkup });
    cache.set('Removed.Page', { updateCount: 1, url: urlOf('Removed.Page'), markup: '' });
    const { onPages } = collector();

    const result = await scrapeWikiPages({
      baseUrl,
      pageIndexes: [{ address: libraryAddress, updateCount: 2, viewCount: 0 }],
      cache,
      onPages,
    });

    expect(result.cache.size).toBe(1);
    expect(result.cache.get('Removed.Page', 1)).toBeUndefined();
  });

  it('should report pages that failed to fetch and not cache them', async () => {
    const { onPages } = collector();

    const result = await scrapeWikiPages({
      baseUrl,
      pageIndexes: [
        { address: libraryAddress, updateCount: 2, viewCount: 0 },
        { address: 'Missing.Page', updateCount: 1, viewCount: 0 },
      ],
      retryOptions: { retries: 0 },
      onPages,
    });

    expect(result.failures.length).toBe(1);
    expect(String(result.failures[0])).toContain('HTTP 404');
    expect(result.cache.size).toBe(1);
  });
});
