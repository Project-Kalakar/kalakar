import type { AdminInput, AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call, type Session } from './api.js';
import { useForm, value } from './forms.js';
import { newRef, uuidV7 } from './ids.js';
import { labelOf, PanelResult, usePanel } from './panel.js';

// The catalogue (checklist 1.45–1.49, DM-10): crafts and categories, the words buyers read, listings
// of pieces, and collections. Until real craft text is written, every word here is a labelled sample
// (decision 0059). A refusal by the database names the rule that refused it (1.49).
type Kind = AdminInput<'texts'>['kind'];
type Codes = AdminOutput<'catalogueCodes'>;

const SLUG_PATTERN = '[a-z0-9]+(-[a-z0-9]+)*';
const PIECE_PATTERN = 'piece_[0-7][0-9A-HJKMNP-TV-Z]{25}';
const CRAFT_PATTERN = 'craft_[0-7][0-9A-HJKMNP-TV-Z]{25}';
const FIRST_FIELD: Record<Kind, string> = {
  craft: 'name',
  listing: 'title',
  category: 'name',
  collection: 'title',
};
const SECOND_FIELD: Record<Kind, string> = {
  craft: 'summary',
  listing: 'description_md',
  category: 'seo_description',
  collection: 'description_md',
};

export function CatalogueScreen({
  session,
  stepUp,
}: {
  readonly session: Session;
  readonly stepUp: () => void;
}) {
  const may = (permission: string) => session.permissions.includes(permission);
  const [revision, setRevision] = useState(0);
  const changed = useCallback(() => {
    setRevision((current) => current + 1);
  }, []);
  const loadCodes = useCallback(() => call('catalogueCodes', null), []);
  const codes = usePanel(loadCodes);
  const loadCategories = useCallback(() => call('categories', null), [revision]);
  const categories = usePanel(loadCategories);
  return (
    <section className="grid gap-5" aria-labelledby="catalogue-heading">
      <h1 id="catalogue-heading" className="text-2xl font-semibold">
        Catalogue
      </h1>
      <Crafts
        revision={revision}
        mayManage={may('catalogue.craft.manage')}
        stepUp={stepUp}
        onChanged={changed}
      />
      <section className="auth-panel grid gap-3 p-5" aria-labelledby="categories-heading">
        <h2 id="categories-heading" className="font-semibold">
          Categories
        </h2>
        <PanelResult
          data={categories.result}
          retry={categories.reload}
          render={(list) =>
            list.length === 0 ? (
              <Notice>No category yet.</Notice>
            ) : (
              <ul className="grid gap-1 text-sm" aria-label="Categories">
                {list.map((category) => (
                  <li key={category.category}>
                    {category.name ?? category.slug} · /shop/{category.slug} ·{' '}
                    {labelOf(category.status)}
                  </li>
                ))}
              </ul>
            )
          }
        />
        {may('catalogue.craft.manage') && <CreateCategory stepUp={stepUp} onChanged={changed} />}
      </section>
      {codes.result.kind === 'ready' && categories.result.kind === 'ready' && (
        <Listings
          revision={revision}
          codes={codes.result.data}
          categories={categories.result.data.filter(({ status }) => status === 'active')}
          mayEdit={may('catalogue.edit')}
          mayPublish={may('catalogue.publish')}
          stepUp={stepUp}
          onChanged={changed}
        />
      )}
      {codes.result.kind === 'ready' && (
        <Collections
          revision={revision}
          codes={codes.result.data}
          mayEdit={may('catalogue.edit')}
          mayPublish={may('catalogue.publish')}
          stepUp={stepUp}
          onChanged={changed}
        />
      )}
    </section>
  );
}

function Crafts({
  revision,
  mayManage,
  stepUp,
  onChanged,
}: {
  readonly revision: number;
  readonly mayManage: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const load = useCallback(() => call('crafts', null), [revision]);
  const crafts = usePanel(load);
  const [open, setOpen] = useState<string>();
  const [formKey, setFormKey] = useState(uuidV7);
  const create = useForm(async (data) => {
    const given = value(data, 'craft').trim();
    await call('createCraft', {
      craft: given === '' ? newRef('craft') : given,
      slug: value(data, 'slug').trim(),
      name: value(data, 'name').trim(),
    });
    setFormKey(uuidV7());
    onChanged();
  }, stepUp);
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="crafts-heading">
      <h2 id="crafts-heading" className="font-semibold">
        Crafts
      </h2>
      <PanelResult
        data={crafts.result}
        retry={crafts.reload}
        render={(list) =>
          list.length === 0 ? (
            <Notice>No craft yet.</Notice>
          ) : (
            <ul className="grid gap-1 text-sm" aria-label="Crafts">
              {list.map((craft) => (
                <li key={craft.craft} className="flex flex-wrap items-center gap-2">
                  <span>
                    {craft.name ?? '(no name)'} · /crafts/{craft.slug}
                  </span>
                  <span className="font-mono text-xs">{craft.craft}</span>
                  <Button
                    variant="secondary"
                    aria-label={`Words of ${craft.craft}`}
                    onClick={() => {
                      setOpen(craft.craft);
                    }}
                  >
                    Words
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      />
      {open !== undefined && (
        <Words key={open} kind="craft" subject={open} stepUp={stepUp} onChanged={onChanged} />
      )}
      {mayManage && (
        <form
          key={formKey}
          onSubmit={create.submit}
          className="grid max-w-xl gap-2"
          aria-label="Create a craft"
        >
          {create.feedback !== undefined && <Notice error>{create.feedback}</Notice>}
          <Field
            name="craft"
            label="Craft ID"
            pattern={CRAFT_PATTERN}
            hint="craft_… already cited by artisans and pieces; empty for a new one"
          />
          <Field
            name="slug"
            label="Address"
            required
            pattern={SLUG_PATTERN}
            hint="/crafts/<address>"
          />
          <Field name="name" label="Name in English" required maxLength={200} />
          <div>
            <Button type="submit" disabled={create.busy}>
              Create craft
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function CreateCategory({
  stepUp,
  onChanged,
}: {
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [category, setCategory] = useState(uuidV7);
  const create = useForm(async (data) => {
    await call('createCategory', {
      category,
      slug: value(data, 'slug').trim(),
      name: value(data, 'name').trim(),
    });
    setCategory(uuidV7());
    onChanged();
  }, stepUp);
  return (
    <form
      key={category}
      onSubmit={create.submit}
      className="grid max-w-xl gap-2"
      aria-label="Create a category"
    >
      {create.feedback !== undefined && <Notice error>{create.feedback}</Notice>}
      <Field
        name="slug"
        label="Category address"
        required
        pattern={SLUG_PATTERN}
        hint="/shop/<address>"
      />
      <Field name="name" label="Category name" required maxLength={200} />
      <div>
        <Button type="submit" disabled={create.busy}>
          Create category
        </Button>
      </div>
    </form>
  );
}

/** A subject's words, by locale: drafts saved, then published to what buyers read. */
function Words({
  kind,
  subject,
  stepUp,
  onChanged,
}: {
  readonly kind: Kind;
  readonly subject: string;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const [revision, setRevision] = useState(0);
  const load = useCallback(() => call('texts', { kind, subject }), [kind, subject, revision]);
  const texts = usePanel(load);
  const first = FIRST_FIELD[kind];
  const second = SECOND_FIELD[kind];
  const save = useForm(async (data) => {
    const fields: Record<string, string> = { [first]: value(data, first).trim() };
    const more = value(data, second).trim();
    if (more !== '') fields[second] = more;
    await call('saveText', {
      kind,
      subject,
      locale: value(data, 'locale') as 'en-IN' | 'hi-IN',
      fields,
    });
    setRevision((current) => current + 1);
  }, stepUp);
  const publish = useForm(async (data) => {
    await call('publishText', {
      kind,
      subject,
      locale: value(data, 'locale') as 'en-IN' | 'hi-IN',
    });
    setRevision((current) => current + 1);
    onChanged();
  }, stepUp);
  const feedback = save.feedback ?? publish.feedback;
  return (
    <div className="grid gap-2 border-t border-[#dce1d8] pt-3" aria-label={`Words of ${subject}`}>
      <PanelResult
        data={texts.result}
        retry={texts.reload}
        render={(list) => (
          <ul className="grid gap-1 text-sm" aria-label={`Texts of ${subject}`}>
            {list.map((text) => (
              <li key={`${text.locale}-${text.state}`}>
                {text.locale} · {text.state} · {text.fields[first] ?? ''}
              </li>
            ))}
          </ul>
        )}
      />
      {feedback !== undefined && <Notice error>{feedback}</Notice>}
      <form
        onSubmit={save.submit}
        className="grid max-w-xl gap-2"
        aria-label={`Save words of ${subject}`}
      >
        <Select name="locale" label="Language" defaultValue="en-IN">
          <option value="en-IN">English (en-IN)</option>
          <option value="hi-IN">Hindi (hi-IN)</option>
        </Select>
        <Field name={first} label={labelOf(first)} required maxLength={2000} />
        <Field name={second} label={labelOf(second.replace('_md', ''))} maxLength={20_000} />
        <div>
          <Button type="submit" variant="secondary" disabled={save.busy}>
            Save draft
          </Button>
        </div>
      </form>
      <form
        onSubmit={publish.submit}
        className="flex flex-wrap items-end gap-2"
        aria-label={`Publish words of ${subject}`}
      >
        <Select name="locale" label="Language to publish" defaultValue="en-IN">
          <option value="en-IN">English (en-IN)</option>
          <option value="hi-IN">Hindi (hi-IN)</option>
        </Select>
        <Button type="submit" disabled={publish.busy}>
          Publish the draft
        </Button>
      </form>
    </div>
  );
}

function ReasonChoice({
  list,
  synthetic,
}: {
  readonly list: readonly string[];
  readonly synthetic: boolean;
}) {
  if (list.length === 0) {
    return <Notice>No reason code has been written yet, so this cannot be done.</Notice>;
  }
  return (
    <Select name="reason" label="Reason" required>
      {list.map((code) => (
        <option key={code} value={code}>
          {synthetic ? `${code} (synthetic, for testing)` : code}
        </option>
      ))}
    </Select>
  );
}

function Listings({
  revision,
  codes,
  categories,
  mayEdit,
  mayPublish,
  stepUp,
  onChanged,
}: {
  readonly revision: number;
  readonly codes: Codes;
  readonly categories: AdminOutput<'categories'>;
  readonly mayEdit: boolean;
  readonly mayPublish: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const load = useCallback(() => call('listings', null), [revision]);
  const listings = usePanel(load);
  const [open, setOpen] = useState<string>();
  const [listingRef, setListingRef] = useState(() => newRef('listing'));
  const create = useForm(async (data) => {
    await call('createListing', {
      listing: listingRef,
      piece: value(data, 'piece').trim(),
      category: value(data, 'category'),
    });
    setOpen(listingRef);
    setListingRef(newRef('listing'));
    onChanged();
  }, stepUp);
  const publish = useForm(async (data) => {
    await call('publishListing', {
      listing: value(data, 'listing'),
      slug: value(data, 'slug').trim(),
    });
    onChanged();
  }, stepUp);
  const unpublish = useForm(async (data) => {
    await call('unpublishListing', {
      listing: value(data, 'listing'),
      reasonCode: value(data, 'reason'),
    });
    onChanged();
  }, stepUp);
  const feedback = publish.feedback ?? unpublish.feedback;
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="listings-heading">
      <h2 id="listings-heading" className="font-semibold">
        Listings
      </h2>
      {feedback !== undefined && <Notice error>{feedback}</Notice>}
      <PanelResult
        data={listings.result}
        retry={listings.reload}
        render={(list) =>
          list.length === 0 ? (
            <Notice>No listing yet.</Notice>
          ) : (
            <ul className="grid gap-3 text-sm" aria-label="Listings">
              {list.map((listing) => (
                <li
                  key={listing.listing}
                  className="grid gap-1"
                  aria-label={`Listing ${listing.listing}`}
                >
                  <span>
                    <span className="font-mono text-xs">{listing.listing}</span> · {listing.piece} ·{' '}
                    <strong>{labelOf(listing.status)}</strong>
                    {listing.slug !== null && ` · ${listing.slug}`}
                    {listing.unpublishReasonCode !== null && ` · ${listing.unpublishReasonCode}`}
                    {listing.reviewReasonCode !== null &&
                      ` · to review: ${listing.reviewReasonCode}`}
                  </span>
                  <div className="flex flex-wrap items-end gap-2">
                    <Button
                      variant="secondary"
                      aria-label={`Words of ${listing.listing}`}
                      onClick={() => {
                        setOpen(listing.listing);
                      }}
                    >
                      Words
                    </Button>
                    {mayPublish && listing.status !== 'published' && (
                      <form
                        onSubmit={publish.submit}
                        className="flex flex-wrap items-end gap-2"
                        aria-label={`Publish ${listing.listing}`}
                      >
                        <input type="hidden" name="listing" value={listing.listing} />
                        <Field
                          name="slug"
                          label="Page address"
                          required
                          pattern={SLUG_PATTERN}
                          defaultValue={listing.slug ?? ''}
                        />
                        <Button type="submit" disabled={publish.busy}>
                          Publish
                        </Button>
                      </form>
                    )}
                    {mayPublish && listing.status === 'published' && (
                      <form
                        onSubmit={unpublish.submit}
                        className="flex flex-wrap items-end gap-2"
                        aria-label={`Unpublish ${listing.listing}`}
                      >
                        <input type="hidden" name="listing" value={listing.listing} />
                        <ReasonChoice list={codes.listing} synthetic={codes.synthetic} />
                        {codes.listing.length > 0 && (
                          <Button type="submit" variant="secondary" disabled={unpublish.busy}>
                            Unpublish
                          </Button>
                        )}
                      </form>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      />
      {open !== undefined && (
        <Words key={open} kind="listing" subject={open} stepUp={stepUp} onChanged={onChanged} />
      )}
      {mayEdit && (
        <form
          key={listingRef}
          onSubmit={create.submit}
          className="grid max-w-xl gap-2"
          aria-label="Create a listing"
        >
          {create.feedback !== undefined && <Notice error>{create.feedback}</Notice>}
          <Field name="piece" label="Piece" required pattern={PIECE_PATTERN} hint="piece_…" />
          {categories.length === 0 ? (
            <Notice>Create a category first.</Notice>
          ) : (
            <Select name="category" label="Category" required>
              {categories.map((category) => (
                <option key={category.category} value={category.category}>
                  {category.name ?? category.slug}
                </option>
              ))}
            </Select>
          )}
          <div>
            <Button type="submit" disabled={create.busy || categories.length === 0}>
              Create listing
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}

function Collections({
  revision,
  codes,
  mayEdit,
  mayPublish,
  stepUp,
  onChanged,
}: {
  readonly revision: number;
  readonly codes: Codes;
  readonly mayEdit: boolean;
  readonly mayPublish: boolean;
  readonly stepUp: () => void;
  readonly onChanged: () => void;
}) {
  const load = useCallback(() => call('collections', null), [revision]);
  const collections = usePanel(load);
  const create = useForm(async () => {
    await call('createCollection', { collection: newRef('coll') });
    onChanged();
  }, stepUp);
  const order = useForm(async (data) => {
    await call('setCollectionListings', {
      collection: value(data, 'collection'),
      listings: value(data, 'listings')
        .split(/[\s,]+/)
        .filter((ref) => ref !== ''),
    });
    onChanged();
  }, stepUp);
  const publish = useForm(async (data) => {
    await call('publishCollection', {
      collection: value(data, 'collection'),
      slug: value(data, 'slug').trim(),
    });
    onChanged();
  }, stepUp);
  const unpublish = useForm(async (data) => {
    await call('unpublishCollection', {
      collection: value(data, 'collection'),
      reasonCode: value(data, 'reason'),
    });
    onChanged();
  }, stepUp);
  const feedback = create.feedback ?? order.feedback ?? publish.feedback ?? unpublish.feedback;
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="collections-heading">
      <h2 id="collections-heading" className="font-semibold">
        Collections
      </h2>
      {feedback !== undefined && <Notice error>{feedback}</Notice>}
      <PanelResult
        data={collections.result}
        retry={collections.reload}
        render={(list) =>
          list.length === 0 ? (
            <Notice>No collection yet.</Notice>
          ) : (
            <ul className="grid gap-3 text-sm" aria-label="Collections">
              {list.map((collection) => (
                <li key={collection.collection} className="grid gap-1">
                  <span>
                    <span className="font-mono text-xs">{collection.collection}</span> ·{' '}
                    {labelOf(collection.status)} · {collection.listings.length} listings
                  </span>
                  {mayEdit && (
                    <form
                      onSubmit={order.submit}
                      className="flex flex-wrap items-end gap-2"
                      aria-label={`Order ${collection.collection}`}
                    >
                      <input type="hidden" name="collection" value={collection.collection} />
                      <Field
                        name="listings"
                        label="Listings, in order"
                        defaultValue={collection.listings.join(' ')}
                      />
                      <Button type="submit" variant="secondary" disabled={order.busy}>
                        Save order
                      </Button>
                    </form>
                  )}
                  {mayPublish && collection.status !== 'published' && (
                    <form
                      onSubmit={publish.submit}
                      className="flex flex-wrap items-end gap-2"
                      aria-label={`Publish ${collection.collection}`}
                    >
                      <input type="hidden" name="collection" value={collection.collection} />
                      <Field
                        name="slug"
                        label="Collection address"
                        required
                        pattern={SLUG_PATTERN}
                        defaultValue={collection.slug ?? ''}
                      />
                      <Button type="submit" disabled={publish.busy}>
                        Publish
                      </Button>
                    </form>
                  )}
                  {mayPublish && collection.status === 'published' && (
                    <form
                      onSubmit={unpublish.submit}
                      className="flex flex-wrap items-end gap-2"
                      aria-label={`Unpublish ${collection.collection}`}
                    >
                      <input type="hidden" name="collection" value={collection.collection} />
                      <ReasonChoice list={codes.collection} synthetic={codes.synthetic} />
                      {codes.collection.length > 0 && (
                        <Button type="submit" variant="secondary" disabled={unpublish.busy}>
                          Unpublish
                        </Button>
                      )}
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      />
      {mayEdit && (
        <form onSubmit={create.submit} aria-label="Create a collection">
          <Button type="submit" variant="secondary" disabled={create.busy}>
            Create a collection
          </Button>
        </form>
      )}
    </section>
  );
}
