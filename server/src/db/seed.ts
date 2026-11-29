// Seeds the library with the bundled, verified Quran excerpts (Tanzil Uthmani text)
// and a starter set of tags. Safe to run again: rows are matched by external key / slug.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import type { Db } from './client.js';
import { contentItems, sources, tags } from './schema.js';
import { newId } from '../lib/ids.js';

interface Catalog {
  arabicSource: { name: string; url: string; notice: string };
  verses: { id: string; surah: number; ayah: number; surahNameEn: string; arabicFull: string; sourceUrl: string }[];
}

const here = fileURLToPath(new URL('.', import.meta.url));
/** The desktop app's verified verse catalog: repo checkout (dev) or copied into the image (Docker). */
export function catalogPath(): string | null {
  const candidates = [process.env.NOOR_SEED_CATALOG, resolve(here, '../../../app/src-tauri/data/taskbar-verses.json'), resolve(here, '../../seed-data/taskbar-verses.json')];
  return candidates.find((p): p is string => Boolean(p && existsSync(p))) ?? null;
}

const STARTER_TAGS: { slug: string; kind: string; en: string; bn: string }[] = [
  { slug: 'hope', kind: 'topic', en: 'Hope', bn: 'আশা' },
  { slug: 'patience', kind: 'topic', en: 'Patience', bn: 'ধৈর্য' },
  { slug: 'gratitude', kind: 'topic', en: 'Gratitude', bn: 'কৃতজ্ঞতা' },
  { slug: 'trust', kind: 'topic', en: 'Trust in Allah', bn: 'আল্লাহর ওপর ভরসা' },
  { slug: 'mercy', kind: 'topic', en: 'Mercy', bn: 'রহমত' },
  { slug: 'prayer', kind: 'topic', en: 'Prayer', bn: 'নামাজ' },
  { slug: 'anxious', kind: 'mood', en: 'Anxious', bn: 'দুশ্চিন্তা' },
  { slug: 'sad', kind: 'mood', en: 'Sad', bn: 'মন খারাপ' },
  { slug: 'morning', kind: 'time', en: 'Morning', bn: 'সকাল' },
  { slug: 'evening', kind: 'time', en: 'Evening', bn: 'সন্ধ্যা' },
  { slug: 'friday', kind: 'occasion', en: 'Friday', bn: 'জুমা' },
  { slug: 'ramadan', kind: 'occasion', en: 'Ramadan', bn: 'রমজান' },
];

export async function seed(db: Db) {
  const path = catalogPath();
  if (!path) throw new Error('Verse catalog not found (set NOOR_SEED_CATALOG)');
  const catalog = JSON.parse(readFileSync(path, 'utf8')) as Catalog;
  let [tanzil] = await db.select().from(sources).where(eq(sources.title, catalog.arabicSource.name));
  if (!tanzil) {
    [tanzil] = await db.insert(sources).values({
      id: newId(), kind: 'quran', title: catalog.arabicSource.name, author: 'Tanzil Project', url: catalog.arabicSource.url,
      license: 'CC BY 3.0 (verbatim copies only)', notice: catalog.arabicSource.notice,
    }).returning();
  }
  let added = 0;
  for (const verse of catalog.verses) {
    const key = `quran:${verse.surah}:${verse.ayah}`;
    const [existing] = await db.select({ id: contentItems.id }).from(contentItems).where(eq(contentItems.externalKey, key));
    if (existing) continue;
    await db.insert(contentItems).values({
      id: newId(), type: 'ayah', status: 'published', verification: 'verified', sourceId: tanzil!.id,
      reference: `Quran ${verse.surah}:${verse.ayah}`, ref: { surah: verse.surah, ayah: verse.ayah, surahNameEn: verse.surahNameEn, url: verse.sourceUrl },
      originalText: verse.arabicFull, originalLang: 'ar', externalKey: key, publishedAt: new Date(),
    });
    added += 1;
  }
  for (const tag of STARTER_TAGS) {
    const [existing] = await db.select({ id: tags.id }).from(tags).where(eq(tags.slug, tag.slug));
    if (!existing) await db.insert(tags).values({ id: newId(), slug: tag.slug, kind: tag.kind, names: { en: tag.en, bn: tag.bn } });
  }
  return { verses: catalog.verses.length, added };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.loadEnvFile('.env'); } catch { /* optional */ }
  const { createDb } = await import('./client.js');
  const { db, sql } = createDb(process.env.DATABASE_URL ?? 'postgres://noor@127.0.0.1:54329/noor', { max: 1 });
  const result = await seed(db);
  console.log(`seeded: ${result.added} new of ${result.verses} verses, tags ensured`);
  await sql.end();
}
