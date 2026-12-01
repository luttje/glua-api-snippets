import { WikiPageCache, wikiPageCacheVersion } from '../../src/scrapers/wiki-page-cache';
import { jest } from '@jest/globals';
import path from 'path';
import zlib from 'zlib';
import fs from 'fs';
import os from 'os';

const baseUrl = 'https://wiki.facepunch.com/gmod';

describe('WikiPageCache', () => {
  let tempDirectory: string;
  let cachePath: string;

  beforeEach(() => {
    tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-page-cache-'));
    cachePath = path.join(tempDirectory, 'nested', 'wiki-cache.json.gz');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  });

  function writeRawCache(data: object) {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, zlib.gzipSync(JSON.stringify(data)));
  }

  it('should round-trip pages through a file', () => {
    const cache = new WikiPageCache(baseUrl);
    cache.set('Entity:Spawn', { updateCount: 3, url: `${baseUrl}/Entity:Spawn?format=text`, markup: '<function/>' });
    cache.set('ENTITY:Think', { updateCount: 7, url: `${baseUrl}/ENTITY:Think?format=text`, markup: '<function/>' });
    cache.save(cachePath);

    const loaded = WikiPageCache.load(cachePath, baseUrl);

    expect(loaded.size).toBe(2);
    expect(loaded.get('Entity:Spawn', 3)).toEqual({ updateCount: 3, url: `${baseUrl}/Entity:Spawn?format=text`, markup: '<function/>' });
    expect(loaded.get('ENTITY:Think', 7)?.updateCount).toBe(7);
  });

  it('should only return a page at the same updateCount', () => {
    const cache = new WikiPageCache(baseUrl);
    cache.set('Entity:Spawn', { updateCount: 3, url: '', markup: '' });

    expect(cache.get('Entity:Spawn', 3)).toBeDefined();
    expect(cache.get('Entity:Spawn', 4)).toBeUndefined();
    expect(cache.get('Entity:Remove', 3)).toBeUndefined();
  });

  it('should be empty when the file does not exist', () => {
    expect(WikiPageCache.load(cachePath, baseUrl).size).toBe(0);
  });

  it('should ignore an unreadable file', () => {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, 'not gzip');

    const warn = jest.spyOn(console, 'warn').mockImplementation(() => { });

    expect(WikiPageCache.load(cachePath, baseUrl).size).toBe(0);
    expect(warn).toHaveBeenCalled();
  });

  it('should ignore a cache of another version', () => {
    writeRawCache({ version: wikiPageCacheVersion + 1, baseUrl, pages: { a: { updateCount: 1, url: '', markup: '' } } });

    const warn = jest.spyOn(console, 'warn').mockImplementation(() => { });

    expect(WikiPageCache.load(cachePath, baseUrl).size).toBe(0);
    expect(warn).toHaveBeenCalled();
  });

  it('should ignore a cache of another wiki', () => {
    writeRawCache({ version: wikiPageCacheVersion, baseUrl: 'https://example.com', pages: { a: { updateCount: 1, url: '', markup: '' } } });

    const warn = jest.spyOn(console, 'warn').mockImplementation(() => { });

    expect(WikiPageCache.load(cachePath, baseUrl).size).toBe(0);
    expect(warn).toHaveBeenCalled();
  });
});
