import {
  CATALOGUE_LOCALES,
  CATEGORY_RETIREMENT_REASONS,
  COLLECTION_UNPUBLISH_REASONS,
  LISTING_UNPUBLISH_REASONS,
  ROOT_LOCALE,
  SYNTHETIC_CATALOGUE_CODES,
  TEXT_FIELDS,
  type CatalogueCodes,
  type CatalogueEntry,
  type CatalogueContract,
  type CategoryView,
  type CraftView,
  type SlugNamespace,
  type TextKind,
  type TextView,
} from '@kalakar/contracts';
import { CollectionChanged, CraftUpdated, ListingUpdated } from '@kalakar/events';
import {
  fromDisplayId,
  isDisplayId,
  isUuidV7,
  newUuidV7,
  toDisplayId,
  type Id,
} from '@kalakar/ids';
import type { ClientSession } from '@kalakar/mongo';
import { authorise, type Authority, type Caller, type Permission } from '@kalakar/permissions';
import { CatalogueError } from '../domain/errors.js';
import {
  collections,
  named,
  writeCatalogueAudit,
  writeCatalogueEvent,
  type CatalogueDeps,
  type CraftDocument,
  type TextDocument,
  listingPayload,
} from './store.js';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CODE = /^[A-Z]+\.[A-Z][A-Z_]*$/;

/** The codes this authority may use: the written ones, and labelled synthetic ones in tests. */
export function codesFor(authority: Authority): CatalogueCodes {
  const synthetic = authority.context.isSynthetic;
  const extra = (list: readonly string[]) => (synthetic ? list : []);
  return {
    listing: [...LISTING_UNPUBLISH_REASONS, ...extra(SYNTHETIC_CATALOGUE_CODES.listing)],
    category: [...CATEGORY_RETIREMENT_REASONS, ...extra(SYNTHETIC_CATALOGUE_CODES.category)],
    collection: [...COLLECTION_UNPUBLISH_REASONS, ...extra(SYNTHETIC_CATALOGUE_CODES.collection)],
    synthetic,
  };
}

/** A subject's internal key from what the console names it by: a display ID, or a category's key. */
export function subjectId(kind: TextKind | SlugNamespace, subject: string): string {
  const prefix = { craft: 'craft', listing: 'listing', collection: 'coll' } as const;
  if (kind === 'category') {
    if (!isUuidV7(subject)) throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
    return subject;
  }
  if (!isDisplayId(prefix[kind], subject)) throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
  return fromDisplayId(prefix[kind], subject);
}

/**
 * Crafts, categories, slugs and every word a buyer reads (tasks 1.45, 1.48; DM-10 §§04–05, 08, 10).
 * A craft holds its identity and slug only; its name is text in the root locale, written with it.
 * A slug once issued is never issued again, and an old one leads to the subject for ever.
 */
export function taxonomy(
  deps: CatalogueDeps,
): Pick<
  CatalogueContract,
  | 'directory'
  | 'listCrafts'
  | 'createCraft'
  | 'listCategories'
  | 'createCategory'
  | 'retireCategory'
  | 'changeSlug'
  | 'texts'
  | 'saveText'
  | 'publishText'
  | 'codes'
> {
  const { mongo } = deps;
  const db = mongo.db;
  const c = collections(db);
  const now = deps.now ?? (() => new Date());
  const ask = (caller: Caller, permission: Permission) =>
    authorise(deps.access(), { caller, permission });

  const rootNames = async (kind: TextKind, ids: readonly string[]) => {
    const texts = await c.text
      .find({
        subject_kind: kind,
        subject_id: { $in: [...ids] },
        locale: ROOT_LOCALE,
        state: 'published',
      })
      .toArray();
    return new Map(texts.map((text) => [text.subject_id, text.fields['name'] ?? null]));
  };

  const craftOut = (craft: CraftDocument, name: string | null): CraftView => ({
    craft: toDisplayId('craft', craft._id as Id<'craft'>),
    slug: craft.slug,
    name,
    version: craft.version,
    createdAt: craft.created_at,
  });

  const issueSlug = (
    session: ClientSession,
    namespace: SlugNamespace,
    slug: string,
    subject: string,
    by: string,
    at: Date,
  ) =>
    named(
      'slug_history',
      () =>
        c.slug.insertOne(
          { _id: newUuidV7(), namespace, slug, subject_id: subject, issued_by: by, issued_at: at },
          { session },
        ),
      { slug_history_never_reissued: 'CATALOGUE.SLUG_TAKEN' },
    );

  const writePublishedText = async (
    session: ClientSession,
    kind: TextKind,
    subject: string,
    locale: string,
    fields: Record<string, string>,
    by: string,
    at: Date,
  ) => {
    const current = await c.text.findOne(
      { subject_kind: kind, subject_id: subject, locale, state: 'published' },
      { session },
    );
    await named('localised_text', () =>
      c.text.updateOne(
        { subject_kind: kind, subject_id: subject, locale, state: 'published' },
        {
          $set: {
            fields,
            version: (current?.version ?? 0) + 1,
            updated_by: by,
            updated_at: at,
          },
          $setOnInsert: { _id: newUuidV7() },
        },
        { upsert: true, session },
      ),
    );
  };

  /** The subject a text or a slug belongs to, as this caller may see it. */
  const subjectOf = async (kind: TextKind, id: string, authority: Authority) => {
    const found =
      kind === 'craft'
        ? await c.craft.findOne({ _id: id })
        : kind === 'listing'
          ? await c.listing.findOne({ _id: id })
          : kind === 'collection'
            ? await c.collection.findOne({ _id: id })
            : await c.category.findOne({ _id: id });
    if (found === null) throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
    if ('is_synthetic' in found && found.is_synthetic !== authority.context.isSynthetic) {
      throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
    }
    return found;
  };

  /**
   * After a subject's published words or slug changed: its version moves on and, where the topic
   * carries the subject, its event says so (DM-10 §10, §13). Categories are not on the topic.
   */
  const announce = async (
    session: ClientSession,
    kind: TextKind,
    id: string,
    authority: Authority,
    at: Date,
  ) => {
    if (kind === 'craft') {
      const craft = await c.craft.findOneAndUpdate(
        { _id: id },
        { $inc: { version: 1 }, $set: { updated_at: at } },
        { session, returnDocument: 'after' },
      );
      if (craft === null) throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
      const name = (
        await c.text.findOne(
          { subject_kind: 'craft', subject_id: id, locale: ROOT_LOCALE, state: 'published' },
          { session },
        )
      )?.fields['name'];
      if (name === undefined) return;
      await writeCatalogueEvent(
        db,
        session,
        CraftUpdated.topic,
        CraftUpdated.create({
          aggregateId: toDisplayId('craft', id as Id<'craft'>),
          context: authority.context,
          payload: { slug: craft.slug, root_name: name },
        }),
        craft.version,
      );
    } else if (kind === 'listing') {
      const listing = await c.listing.findOneAndUpdate(
        { _id: id },
        { $inc: { version: 1 }, $set: { updated_at: at } },
        { session, returnDocument: 'after' },
      );
      if (listing === null) throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
      if (listing.status !== 'published') return;
      await writeCatalogueEvent(
        db,
        session,
        ListingUpdated.topic,
        ListingUpdated.create({
          aggregateId: toDisplayId('listing', id as Id<'listing'>),
          context: authority.context,
          payload: {
            ...listingPayload(listing),
            review_reason_code: listing.review_reason_code ?? null,
          },
        }),
        listing.version,
      );
    } else if (kind === 'collection') {
      const collection = await c.collection.findOneAndUpdate(
        { _id: id },
        { $inc: { version: 1 }, $set: { updated_at: at } },
        { session, returnDocument: 'after' },
      );
      if (collection === null) throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
      const entries = await c.entry
        .find({ collection_id: id }, { session })
        .sort({ position: 1 })
        .toArray();
      await writeCatalogueEvent(
        db,
        session,
        CollectionChanged.topic,
        CollectionChanged.create({
          aggregateId: toDisplayId('coll', id as Id<'coll'>),
          context: authority.context,
          payload: {
            status: collection.status,
            slug: collection.slug ?? null,
            listing_refs: entries.map((entry) =>
              toDisplayId('listing', entry.listing_id as Id<'listing'>),
            ),
          },
        }),
        collection.version,
      );
    } else {
      await c.category.updateOne(
        { _id: id },
        { $inc: { version: 1 }, $set: { updated_at: at } },
        { session },
      );
    }
  };

  const audit = (
    session: ClientSession,
    authority: Authority,
    entityType: string,
    entityId: string,
    action: string,
  ) =>
    writeCatalogueAudit(db, session, {
      ...authority,
      entityType,
      entityId,
      action,
      change: { kind: 'command' },
    });

  const categoryView = async (id: string): Promise<CategoryView | undefined> => {
    const category = await c.category.findOne({ _id: id });
    if (category === null) return undefined;
    const names = await rootNames('category', [id]);
    return {
      category: category._id,
      slug: category.slug,
      name: names.get(id) ?? null,
      status: category.status,
      retiredReasonCode: category.retired_reason_code ?? null,
    };
  };

  const textOut = (text: TextDocument, subject: string): TextView => ({
    kind: text.subject_kind,
    subject,
    locale: text.locale,
    state: text.state,
    fields: text.fields,
    version: text.version,
    updatedAt: text.updated_at,
  });

  const checkFields = (kind: TextKind, fields: Readonly<Record<string, string>>) => {
    const allowed: readonly string[] = TEXT_FIELDS[kind];
    const names = Object.keys(fields);
    if (
      names.some((name) => !allowed.includes(name)) ||
      Object.values(fields).some((value) => value.trim() === '') ||
      !names.includes(allowed[0] ?? '')
    ) {
      throw new CatalogueError('CATALOGUE.BAD_TEXT');
    }
  };

  return {
    async directory(caller) {
      const authority = await ask(caller, 'catalogue.view');
      const scoped = { is_synthetic: authority.context.isSynthetic };
      // A single snapshot. Never include actors, draft bodies or addresses
      // whose owner is outside this view. Categories are shared under DM-10.
      return mongo.transaction(async (session) => {
        const output: CatalogueEntry[] = [];
        const options = { session, projection: { _id: 1, slug: 1 } };
        const group = async (
          kind: TextKind,
          subjects: readonly { _id: string; slug?: string }[],
        ) => {
          if (subjects.length === 0) return;
          const rows = new Map<string, CatalogueEntry>();
          const prefix = { craft: 'craft', listing: 'listing', collection: 'coll' } as const;
          for (const doc of subjects) {
            const entry: CatalogueEntry = {
              kind,
              subject:
                kind === 'category'
                  ? doc._id
                  : toDisplayId(prefix[kind], doc._id as Id<(typeof prefix)[keyof typeof prefix]>),
              slug: doc.slug ?? null,
              published: null,
              draft: null,
              addresses: [],
            };
            rows.set(doc._id, entry);
            output.push(entry);
          }
          const ids = [...rows.keys()];
          const texts = await c.text
            .find(
              { subject_kind: kind, subject_id: { $in: ids }, locale: ROOT_LOCALE },
              {
                session,
                projection: {
                  subject_id: 1,
                  state: 1,
                  version: 1,
                  'fields.name': 1,
                  'fields.title': 1,
                },
              },
            )
            .toArray();
          for (const text of texts) {
            const row = rows.get(text.subject_id);
            const title = text.fields[TEXT_FIELDS[kind][0]];
            if (row && title !== undefined) row[text.state] = { version: text.version, title };
          }
          const addresses = await c.slug
            .find(
              { namespace: kind, subject_id: { $in: ids } },
              { session, projection: { subject_id: 1, slug: 1, issued_at: 1 } },
            )
            .sort({ issued_at: -1, _id: 1 })
            .toArray();
          for (const row of addresses)
            rows
              .get(row.subject_id)
              ?.addresses.push({ slug: row.slug, issuedAt: row.issued_at.toISOString() });
        };
        await group('craft', await c.craft.find(scoped, options).toArray());
        await group('category', await c.category.find({}, options).toArray());
        await group('listing', await c.listing.find(scoped, options).toArray());
        await group('collection', await c.collection.find(scoped, options).toArray());
        return output;
      });
    },
    async listCrafts(caller) {
      const authority = await ask(caller, 'catalogue.view');
      const crafts = await c.craft
        .find({ is_synthetic: authority.context.isSynthetic })
        .sort({ slug: 1 })
        .toArray();
      const names = await rootNames(
        'craft',
        crafts.map((craft) => craft._id),
      );
      return crafts.map((craft) => craftOut(craft, names.get(craft._id) ?? null));
    },

    async createCraft(caller, input) {
      if (
        !isDisplayId('craft', input.craft) ||
        !SLUG.test(input.slug) ||
        input.name.trim() === ''
      ) {
        throw new CatalogueError('CATALOGUE.BAD_CRAFT');
      }
      const authority = await ask(caller, 'catalogue.craft.manage');
      const id = fromDisplayId('craft', input.craft);
      const name = input.name.trim();
      const same = async () => {
        const craft = await c.craft.findOne({ _id: id });
        if (craft === null) return undefined;
        const names = await rootNames('craft', [id]);
        if (
          craft.slug !== input.slug ||
          names.get(id) !== name ||
          craft.is_synthetic !== authority.context.isSynthetic
        ) {
          throw new CatalogueError('CATALOGUE.CONFLICT');
        }
        return craftOut(craft, name);
      };
      const earlier = await same();
      if (earlier !== undefined) return earlier;
      const at = now();
      const by = authority.context.actor;
      try {
        await mongo.transaction(async (session) => {
          await named(
            'craft',
            () =>
              c.craft.insertOne(
                {
                  _id: id,
                  slug: input.slug,
                  version: 1,
                  is_synthetic: authority.context.isSynthetic,
                  created_by: by,
                  created_at: at,
                  updated_at: at,
                },
                { session },
              ),
            { craft_by_slug: 'CATALOGUE.SLUG_TAKEN' },
          );
          await issueSlug(session, 'craft', input.slug, id, by, at);
          // DM-10 §12: every craft has a published name in the root locale from its first moment.
          await writePublishedText(session, 'craft', id, ROOT_LOCALE, { name }, by, at);
          await writeCatalogueEvent(
            db,
            session,
            CraftUpdated.topic,
            CraftUpdated.create({
              aggregateId: input.craft,
              context: authority.context,
              payload: { slug: input.slug, root_name: name },
            }),
            1,
          );
          await audit(session, authority, 'craft', input.craft, 'created');
        });
      } catch (error) {
        // Another request with this ID got there first: the check says whether it was this one.
        if (error instanceof CatalogueError && error.rules.includes('_id_')) {
          const again = await same();
          if (again !== undefined) return again;
        }
        throw error;
      }
      const saved = await same();
      if (saved === undefined) throw new CatalogueError('CATALOGUE.NOT_SAVED');
      return saved;
    },

    async listCategories(caller) {
      await ask(caller, 'catalogue.view');
      const categories = await c.category.find({}).sort({ slug: 1 }).toArray();
      const names = await rootNames(
        'category',
        categories.map((category) => category._id),
      );
      return categories.map((category): CategoryView => ({
        category: category._id,
        slug: category.slug,
        name: names.get(category._id) ?? null,
        status: category.status,
        retiredReasonCode: category.retired_reason_code ?? null,
      }));
    },

    async createCategory(caller, input) {
      if (!isUuidV7(input.category) || !SLUG.test(input.slug) || input.name.trim() === '') {
        throw new CatalogueError('CATALOGUE.BAD_CATEGORY');
      }
      const authority = await ask(caller, 'catalogue.craft.manage');
      const name = input.name.trim();
      const view = () => categoryView(input.category);
      const earlier = await c.category.findOne({ _id: input.category });
      if (earlier !== null) {
        const shown = await view();
        if (earlier.slug !== input.slug || shown?.name !== name) {
          throw new CatalogueError('CATALOGUE.CONFLICT');
        }
        return shown;
      }
      const at = now();
      const by = authority.context.actor;
      await mongo.transaction(async (session) => {
        await named(
          'category',
          () =>
            c.category.insertOne(
              {
                _id: input.category,
                slug: input.slug,
                status: 'active',
                version: 1,
                created_by: by,
                created_at: at,
                updated_at: at,
              },
              { session },
            ),
          { category_by_slug: 'CATALOGUE.SLUG_TAKEN' },
        );
        await issueSlug(session, 'category', input.slug, input.category, by, at);
        await writePublishedText(
          session,
          'category',
          input.category,
          ROOT_LOCALE,
          { name },
          by,
          at,
        );
        await audit(session, authority, 'category', input.category, 'created');
      });
      const saved = await view();
      if (saved === undefined) throw new CatalogueError('CATALOGUE.NOT_SAVED');
      return saved;
    },

    async retireCategory(caller, input) {
      if (!isUuidV7(input.category) || !CODE.test(input.reasonCode)) {
        throw new CatalogueError('CATALOGUE.BAD_CATEGORY');
      }
      const authority = await ask(caller, 'catalogue.craft.manage');
      if (!codesFor(authority).category.includes(input.reasonCode)) {
        throw new CatalogueError('CATALOGUE.CODE_UNKNOWN');
      }
      const category = await c.category.findOne({ _id: input.category });
      if (category === null) throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
      if (category.status === 'active') {
        const at = now();
        await mongo.transaction(async (session) => {
          const { matchedCount } = await named('category', () =>
            c.category.updateOne(
              { _id: input.category, status: 'active', version: category.version },
              {
                $set: {
                  status: 'retired',
                  retired_at: at,
                  retired_reason_code: input.reasonCode,
                  updated_at: at,
                },
                $inc: { version: 1 },
              },
              { session },
            ),
          );
          if (matchedCount !== 1) throw new CatalogueError('CATALOGUE.CHANGED_MEANWHILE');
          await audit(session, authority, 'category', input.category, 'retired');
        });
      }
      const saved = await categoryView(input.category);
      if (saved === undefined) throw new CatalogueError('CATALOGUE.NOT_SAVED');
      return saved;
    },

    async changeSlug(caller, input) {
      if (!SLUG.test(input.slug)) throw new CatalogueError('CATALOGUE.BAD_SLUG');
      const permission: Permission =
        input.namespace === 'craft' || input.namespace === 'category'
          ? 'catalogue.craft.manage'
          : 'catalogue.edit';
      const authority = await ask(caller, permission);
      const id = subjectId(input.namespace, input.subject);
      const subject = await subjectOf(input.namespace, id, authority);
      if (subject.slug === input.slug) return;
      const at = now();
      await mongo.transaction(async (session) => {
        // A subject may go back to a slug it once had; no other subject ever gets it.
        const issued = await c.slug.findOne(
          { namespace: input.namespace, slug: input.slug },
          { session },
        );
        if (issued !== null && issued.subject_id !== id) {
          throw new CatalogueError('CATALOGUE.SLUG_TAKEN');
        }
        if (issued === null) {
          await issueSlug(session, input.namespace, input.slug, id, authority.context.actor, at);
        }
        const target =
          input.namespace === 'craft'
            ? c.craft
            : input.namespace === 'listing'
              ? c.listing
              : input.namespace === 'collection'
                ? c.collection
                : c.category;
        const uniques: Record<string, 'CATALOGUE.SLUG_TAKEN'> = {
          craft_by_slug: 'CATALOGUE.SLUG_TAKEN',
          category_by_slug: 'CATALOGUE.SLUG_TAKEN',
          listing_by_slug: 'CATALOGUE.SLUG_TAKEN',
          collection_by_slug: 'CATALOGUE.SLUG_TAKEN',
        };
        const { matchedCount } = await named(
          input.namespace,
          () =>
            (target as typeof c.craft).updateOne(
              { _id: id, version: subject.version },
              { $set: { slug: input.slug } },
              { session },
            ),
          uniques,
        );
        if (matchedCount !== 1) throw new CatalogueError('CATALOGUE.CHANGED_MEANWHILE');
        await announce(session, input.namespace, id, authority, at);
        await audit(
          session,
          authority,
          input.namespace,
          input.namespace === 'category' ? id : input.subject,
          'slug_changed',
        );
      });
    },

    async texts(caller, input) {
      const authority = await ask(caller, 'catalogue.view');
      const id = subjectId(input.kind, input.subject);
      await subjectOf(input.kind, id, authority);
      const texts = await c.text
        .find({ subject_kind: input.kind, subject_id: id })
        .sort({ locale: 1, state: 1 })
        .toArray();
      return texts.map((text) => textOut(text, input.subject));
    },

    async saveText(caller, input) {
      if (!(CATALOGUE_LOCALES as readonly string[]).includes(input.locale)) {
        throw new CatalogueError('CATALOGUE.BAD_TEXT');
      }
      checkFields(input.kind, input.fields);
      const authority = await ask(
        caller,
        input.locale === ROOT_LOCALE ? 'catalogue.content.edit' : 'catalogue.translation.edit',
      );
      const id = subjectId(input.kind, input.subject);
      await subjectOf(input.kind, id, authority);
      const at = now();
      await mongo.transaction(async (session) => {
        const draft = await c.text.findOne(
          { subject_kind: input.kind, subject_id: id, locale: input.locale, state: 'draft' },
          { session },
        );
        const draftId = draft?._id ?? newUuidV7();
        await named('localised_text', () =>
          c.text.updateOne(
            { subject_kind: input.kind, subject_id: id, locale: input.locale, state: 'draft' },
            {
              $set: {
                fields: { ...input.fields },
                version: (draft?.version ?? 0) + 1,
                updated_by: authority.context.actor,
                updated_at: at,
              },
              $setOnInsert: { _id: draftId },
            },
            { upsert: true, session },
          ),
        );
        await audit(session, authority, 'localised_text', draftId, 'draft_saved');
      });
      const saved = await c.text.findOne({
        subject_kind: input.kind,
        subject_id: id,
        locale: input.locale,
        state: 'draft',
      });
      if (saved === null) throw new CatalogueError('CATALOGUE.NOT_SAVED');
      return textOut(saved, input.subject);
    },

    async publishText(caller, input) {
      const authority = await ask(caller, 'catalogue.content.publish');
      const id = subjectId(input.kind, input.subject);
      await subjectOf(input.kind, id, authority);
      const at = now();
      await mongo.transaction(async (session) => {
        const draft = await c.text.findOne(
          { subject_kind: input.kind, subject_id: id, locale: input.locale, state: 'draft' },
          { session },
        );
        if (draft === null) throw new CatalogueError('CATALOGUE.NO_DRAFT');
        await writePublishedText(
          session,
          input.kind,
          id,
          input.locale,
          draft.fields,
          authority.context.actor,
          at,
        );
        // DM-10 §10: the draft may then be discarded; it is, so one draft at a time is the rule.
        await c.text.deleteOne({ _id: draft._id }, { session });
        await announce(session, input.kind, id, authority, at);
        await audit(session, authority, 'localised_text', draft._id, 'published');
      });
      const saved = await c.text.findOne({
        subject_kind: input.kind,
        subject_id: id,
        locale: input.locale,
        state: 'published',
      });
      if (saved === null) throw new CatalogueError('CATALOGUE.NOT_SAVED');
      return textOut(saved, input.subject);
    },

    async codes(caller) {
      return codesFor(await ask(caller, 'catalogue.view'));
    },
  };
}
