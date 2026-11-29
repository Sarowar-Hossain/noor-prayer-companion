// Noor database schema. See docs/adr/0004-backend-and-database.md.
//
// Conventions
// - ids are UUIDv7 (time ordered; clients may create them offline).
// - syncable tables carry created_at / updated_at / deleted_at (tombstone) and
//   `version`, which a trigger (migration 0001) sets from one global sequence
//   on every insert and update. Clients pull "everything with version > N".
// - jsonb is used for things that grow per feature (names per language,
//   per-feature settings, structured references) so new features rarely need
//   a migration.
import { sql } from 'drizzle-orm';
import {
  bigint, bigserial, boolean, index, integer, jsonb, pgTable, primaryKey, real, smallint, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** created_at, updated_at, deleted_at, version: on every syncable table. */
const syncColumns = {
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at'),
  version: bigint('version', { mode: 'number' }).notNull().default(0),
};

export type Names = Record<string, string>;

// ---------------------------------------------------------------- identity

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  email: text('email').notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  displayName: text('display_name').notNull().default(''),
  avatarUrl: text('avatar_url'),
  locale: text('locale').notNull().default('en'),
  /** user | editor | admin */
  role: text('role').notNull().default('user'),
  /** active | disabled */
  status: text('status').notNull().default('active'),
  /** Opt-in: record interaction events for smarter ordering. */
  personalization: boolean('personalization').notNull().default(false),
  lastLoginAt: ts('last_login_at'),
  ...syncColumns,
}, (t) => [uniqueIndex('users_email_key').on(sql`lower(${t.email})`)]);

export const authIdentities = pgTable('auth_identities', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** password | google (later: apple, phone) */
  provider: text('provider').notNull(),
  /** Google `sub`, or the lower-cased email for passwords. */
  subject: text('subject').notNull(),
  passwordHash: text('password_hash'),
  createdAt: ts('created_at').notNull().defaultNow(),
  lastUsedAt: ts('last_used_at'),
}, (t) => [
  uniqueIndex('auth_identities_provider_subject_key').on(t.provider, t.subject),
  index('auth_identities_user_idx').on(t.userId),
]);

export const devices = pgTable('devices', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** windows | android | ios | web */
  platform: text('platform').notNull(),
  name: text('name').notNull().default(''),
  appVersion: text('app_version').notNull().default(''),
  createdAt: ts('created_at').notNull().defaultNow(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
}, (t) => [index('devices_user_idx').on(t.userId)]);

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id').references(() => devices.id, { onDelete: 'set null' }),
  /** All refresh tokens descended from one login share a family. */
  familyId: uuid('family_id').notNull(),
  /** SHA-256 of the refresh token; the token itself is never stored. */
  refreshHash: text('refresh_hash').notNull(),
  userAgent: text('user_agent').notNull().default(''),
  createdAt: ts('created_at').notNull().defaultNow(),
  lastUsedAt: ts('last_used_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  /** Set when this token was rotated: using it again means theft. */
  replacedBy: uuid('replaced_by'),
}, (t) => [
  uniqueIndex('sessions_refresh_hash_key').on(t.refreshHash),
  index('sessions_user_idx').on(t.userId),
  index('sessions_family_idx').on(t.familyId),
]);

/** One-time tokens: desktop login codes; later email verification and password reset. */
export const authTokens = pgTable('auth_tokens', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  purpose: text('purpose').notNull(),
  tokenHash: text('token_hash').notNull(),
  /** Purpose-specific data, e.g. the PKCE challenge of a desktop login code. */
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: ts('created_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
}, (t) => [uniqueIndex('auth_tokens_hash_key').on(t.tokenHash)]);

// ---------------------------------------------------------------- content library

export const sources = pgTable('sources', {
  id: uuid('id').primaryKey(),
  /** quran | hadith_collection | book | person | website | other */
  kind: text('kind').notNull(),
  title: text('title').notNull(),
  author: text('author').notNull().default(''),
  url: text('url').notNull().default(''),
  license: text('license').notNull().default(''),
  notice: text('notice').notNull().default(''),
  ...syncColumns,
});

export const CONTENT_TYPES = ['ayah', 'hadith', 'dua', 'dhikr', 'quote', 'custom'] as const;
export type ContentType = (typeof CONTENT_TYPES)[number];
/** Types that may only be shown as such when verified and sourced. */
export const SCRIPTURE_TYPES: readonly ContentType[] = ['ayah', 'hadith'];

export const contentItems = pgTable('content_items', {
  id: uuid('id').primaryKey(),
  /** null = official library; set = a user's own message (type custom). */
  ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
  type: text('type').$type<ContentType>().notNull(),
  /** draft | published | archived (official rows); user rows are always published. */
  status: text('status').notNull().default('draft'),
  /** unverified | verified */
  verification: text('verification').notNull().default('unverified'),
  sourceId: uuid('source_id').references(() => sources.id, { onDelete: 'set null' }),
  /** Human reference, e.g. "Quran 94:5", "Sahih al-Bukhari 6018". */
  reference: text('reference').notNull().default(''),
  /** Structured reference, e.g. {"surah":94,"ayah":5} or {"collection":"bukhari","number":6018}. */
  ref: jsonb('ref').$type<Record<string, unknown>>().notNull().default({}),
  originalText: text('original_text').notNull(),
  /** BCP-47-ish language of original_text: ar, bn, en, ... */
  originalLang: text('original_lang').notNull(),
  /** Person a saying is attributed to (quotes). */
  attribution: text('attribution').notNull().default(''),
  /** Hadith grading as stated by the source (e.g. "Sahih"). */
  grade: text('grade').notNull().default(''),
  /** Stable key for imported rows (e.g. "quran:94:5") so re-imports update instead of duplicating. */
  externalKey: text('external_key'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdBy: uuid('created_by'),
  updatedBy: uuid('updated_by'),
  publishedAt: ts('published_at'),
  ...syncColumns,
}, (t) => [
  index('content_items_owner_idx').on(t.ownerUserId),
  index('content_items_version_idx').on(t.version),
  index('content_items_type_status_idx').on(t.type, t.status),
  uniqueIndex('content_items_external_key').on(t.externalKey),
]);

export const contentTranslations = pgTable('content_translations', {
  id: uuid('id').primaryKey(),
  itemId: uuid('item_id').notNull().references(() => contentItems.id, { onDelete: 'cascade' }),
  lang: text('lang').notNull(),
  text: text('text').notNull(),
  translator: text('translator').notNull().default(''),
  sourceId: uuid('source_id').references(() => sources.id, { onDelete: 'set null' }),
  verification: text('verification').notNull().default('unverified'),
  ...syncColumns,
}, (t) => [
  uniqueIndex('content_translations_item_lang_key').on(t.itemId, t.lang),
  index('content_translations_version_idx').on(t.version),
]);

export const tags = pgTable('tags', {
  id: uuid('id').primaryKey(),
  slug: text('slug').notNull(),
  /** topic | mood | occasion | time */
  kind: text('kind').notNull().default('topic'),
  names: jsonb('names').$type<Names>().notNull().default({}),
  ...syncColumns,
}, (t) => [uniqueIndex('tags_slug_key').on(t.slug)]);

export const contentItemTags = pgTable('content_item_tags', {
  itemId: uuid('item_id').notNull().references(() => contentItems.id, { onDelete: 'cascade' }),
  tagId: uuid('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
  /** 1 = set by an editor; lower values may come from automatic tagging later. */
  weight: real('weight').notNull().default(1),
}, (t) => [primaryKey({ columns: [t.itemId, t.tagId] }), index('content_item_tags_tag_idx').on(t.tagId)]);

export const collections = pgTable('collections', {
  id: uuid('id').primaryKey(),
  slug: text('slug').notNull(),
  /** null = official (editors); set = a user's list (later). */
  ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'cascade' }),
  names: jsonb('names').$type<Names>().notNull().default({}),
  descriptions: jsonb('descriptions').$type<Names>().notNull().default({}),
  published: boolean('published').notNull().default(false),
  sort: integer('sort').notNull().default(0),
  ...syncColumns,
}, (t) => [uniqueIndex('collections_slug_key').on(t.slug)]);

export const collectionItems = pgTable('collection_items', {
  collectionId: uuid('collection_id').notNull().references(() => collections.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id').notNull().references(() => contentItems.id, { onDelete: 'cascade' }),
  position: integer('position').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.collectionId, t.itemId] })]);

// ---------------------------------------------------------------- user data

/** The user's relation to an item: the playlist, favourites, "don't show again". */
export const userItemStates = pgTable('user_item_states', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  itemId: uuid('item_id').notNull().references(() => contentItems.id, { onDelete: 'cascade' }),
  favorite: boolean('favorite').notNull().default(false),
  hidden: boolean('hidden').notNull().default(false),
  inRotation: boolean('in_rotation').notNull().default(true),
  position: integer('position').notNull().default(0),
  ...syncColumns,
}, (t) => [primaryKey({ columns: [t.userId, t.itemId] }), index('user_item_states_version_idx').on(t.userId, t.version)]);

/** One jsonb document per feature namespace (taskbarReminder, prayer, ...). */
export const userSettings = pgTable('user_settings', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  namespace: text('namespace').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  ...syncColumns,
}, (t) => [primaryKey({ columns: [t.userId, t.namespace] })]);

/** Timed reminders (mobile/AI phase): what to show and when. */
export const reminders = pgTable('reminders', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  /** prayer | content | custom */
  kind: text('kind').notNull(),
  title: text('title').notNull().default(''),
  itemId: uuid('item_id').references(() => contentItems.id, { onDelete: 'set null' }),
  /** e.g. {"type":"daily","minute":420} or {"type":"prayer","prayer":"fajr","offsetMinutes":-10} */
  schedule: jsonb('schedule').$type<Record<string, unknown>>().notNull().default({}),
  timezone: text('timezone').notNull().default('UTC'),
  enabled: boolean('enabled').notNull().default(true),
  ...syncColumns,
}, (t) => [index('reminders_user_version_idx').on(t.userId, t.version)]);

// ---------------------------------------------------------------- learning signal

/** Append-only, recorded only for users with personalization = true. */
export const interactionEvents = pgTable('interaction_events', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  deviceId: uuid('device_id'),
  itemId: uuid('item_id').references(() => contentItems.id, { onDelete: 'set null' }),
  /** shown | clicked | favorited | unfavorited | hidden | skipped | copied | snoozed */
  event: text('event').notNull(),
  /** taskbar | card | app | mobile | notification */
  surface: text('surface').notNull().default(''),
  /** 0-23 in the user's local time; enough for "what fits this hour" without exact timestamps of daily life. */
  localHour: smallint('local_hour'),
  context: jsonb('context').$type<Record<string, unknown>>().notNull().default({}),
  occurredAt: ts('occurred_at').notNull().defaultNow(),
}, (t) => [index('interaction_events_user_time_idx').on(t.userId, t.occurredAt)]);

/** Tables the sync endpoint serves, in dependency order. */
export const SYNC_TABLES = ['sources', 'content_items', 'content_translations', 'tags', 'collections', 'user_item_states', 'user_settings', 'reminders'] as const;
