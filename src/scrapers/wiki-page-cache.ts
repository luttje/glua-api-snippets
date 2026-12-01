import path from 'path';
import zlib from 'zlib';
import fs from 'fs';

/**
 * Bump this when the cache format changes, so older caches are ignored instead of misread.
 */
export const wikiPageCacheVersion = 1;

export type WikiPageCacheEntry = {
  /** The page's updateCount from the wiki page list when the markup was fetched */
  updateCount: number;
  /** The url the markup was fetched from */
  url: string;
  markup: string;
};

type WikiPageCacheData = {
  version: number;
  baseUrl: string;
  pages: Record<string, WikiPageCacheEntry>;
};

/**
 * Raw page markup keyed by page address, so only pages whose updateCount
 * changed need to be fetched from the wiki again.
 */
export class WikiPageCache {
  private readonly pages = new Map<string, WikiPageCacheEntry>();

  constructor(
    public readonly baseUrl: string
  ) { }

  /**
   * Loads the cache from a gzipped json file. Returns an empty cache when the file
   * is missing, unreadable or was written for another format version or wiki.
   */
  public static load(filePath: string, baseUrl: string): WikiPageCache {
    const cache = new WikiPageCache(baseUrl);

    if (!fs.existsSync(filePath))
      return cache;

    let data: WikiPageCacheData;

    try {
      data = JSON.parse(zlib.gunzipSync(fs.readFileSync(filePath)).toString('utf8'));
    } catch (e) {
      console.warn(`Ignoring unreadable wiki page cache ${filePath}: ${e}`);
      return cache;
    }

    if (data?.version !== wikiPageCacheVersion) {
      console.warn(`Ignoring wiki page cache ${filePath}: version ${data?.version} is not ${wikiPageCacheVersion}`);
      return cache;
    }

    if (data.baseUrl !== baseUrl) {
      console.warn(`Ignoring wiki page cache ${filePath}: it is for ${data.baseUrl}, not ${baseUrl}`);
      return cache;
    }

    for (const [address, entry] of Object.entries(data.pages ?? {}))
      cache.pages.set(address, entry);

    return cache;
  }

  public get size(): number {
    return this.pages.size;
  }

  /**
   * Returns the cached page, but only if it is still at the given updateCount.
   */
  public get(address: string, updateCount: number): WikiPageCacheEntry | undefined {
    const entry = this.pages.get(address);

    if (!entry || entry.updateCount !== updateCount)
      return undefined;

    return entry;
  }

  public set(address: string, entry: WikiPageCacheEntry): void {
    this.pages.set(address, entry);
  }

  public save(filePath: string): void {
    const data: WikiPageCacheData = {
      version: wikiPageCacheVersion,
      baseUrl: this.baseUrl,
      pages: Object.fromEntries(this.pages),
    };

    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, zlib.gzipSync(JSON.stringify(data)));
  }
}
