import { TEXT_FIELDS, type AdminInput, type AdminOutput } from '@kalakar/contracts/admin';
import { Button, Field, Notice, Select } from '@kalakar/ui';
import { useCallback, useState, type ReactNode } from 'react';
import { call, type Session } from './api.js';
import { rupees } from './artisans.js';
import { useForm, value } from './forms.js';
import { newRef, uuidV7 } from './ids.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';
import './catalogue.css';

type Kind = AdminInput<'texts'>['kind'];
type Tab = Kind | 'addresses';
type Entry = AdminOutput<'catalogueDirectory'>[number];
type Codes = AdminOutput<'catalogueCodes'>;
type Listing = AdminOutput<'listings'>[number];
type Collection = AdminOutput<'collections'>[number];
interface Staff {
  session: Session;
  stepUp: () => void;
}
type Actions = Staff & { refresh: () => void };
type Registrations = ReturnType<typeof usePanel<AdminOutput<'giRegistrations'>>>;
type Book = Awaited<ReturnType<typeof readBook>>;
const SLUG_PATTERN = '[a-z0-9]+(-[a-z0-9]+)*';
const PIECE_PATTERN = 'piece_[0-7][0-9A-HJKMNP-TV-Z]{25}';
const CRAFT_PATTERN = 'craft_[0-7][0-9A-HJKMNP-TV-Z]{25}';
const path = {
  craft: '/crafts/',
  category: '/categories/',
  listing: '/pieces/',
  collection: '/collections/',
};
const headings = {
  craft: 'Crafts',
  category: 'Categories',
  listing: 'Listings',
  collection: 'Collections',
  addresses: 'Web addresses',
};
const tabs: Tab[] = ['craft', 'category', 'listing', 'collection', 'addresses'];

async function readBook() {
  const [crafts, categories, listings, collections, directory, codes] = await Promise.all([
    call('crafts', null),
    call('categories', null),
    call('listings', null),
    call('collections', null),
    call('catalogueDirectory', null),
    call('catalogueCodes', null),
  ]);
  const bySubject = new Map(directory.map((row) => [row.kind + '/' + row.subject, row]));
  return { crafts, categories, listings, collections, directory, codes, bySubject };
}
function findEntry(book: Book, kind: Kind, subject: string) {
  return book.bySubject.get(kind + '/' + subject);
}
function title(book: Book, kind: Kind, subject: string) {
  const row = findEntry(book, kind, subject);
  return row?.published?.title ?? row?.draft?.title ?? subject;
}
function mayEdit(session: Session, kind: Kind) {
  return session.permissions.includes(
    kind === 'category' || kind === 'craft' ? 'catalogue.craft.manage' : 'catalogue.edit',
  );
}
function State({ status }: { status: string }) {
  return (
    <span className="cat-state" data-status={status}>
      {labelOf(status)}
    </span>
  );
}
function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div data-label={label}>
      <div>{children}</div>
    </div>
  );
}
function Columns({ labels }: { labels: string[] }) {
  return (
    <div className="cat-line cat-head" aria-hidden>
      {labels.map((label) => (
        <span key={label}>{label}</span>
      ))}
    </div>
  );
}

export function CatalogueScreen({ session, stepUp }: Staff) {
  const data = usePanel(readBook);
  const seeGI = session.permissions.includes('provenance.view');
  const readGI = useCallback(
    () => (seeGI ? call('giRegistrations', null) : Promise.resolve([])),
    [seeGI],
  );
  const registrations = usePanel(readGI);
  const gi = seeGI ? registrations : undefined;
  const [tab, select] = useState<Tab>('craft');
  const [opened, open] = useState<{ kind: Kind; subject: string }>();
  const change = (next: Tab) => {
    if (next !== tab) {
      select(next);
      open(undefined);
    }
  };
  const actions = { session, stepUp, refresh: data.reload };
  return (
    <section className="cat-page" aria-labelledby="catalogue-heading">
      <header>
        <div className="grid gap-2">
          <span className="kicker">Shop</span>
          <h1 id="catalogue-heading">Catalogue</h1>
        </div>
        <p>English on the shop · English and Hindi in the editor</p>
      </header>
      <PanelResult
        data={data.result}
        retry={data.reload}
        render={(book) => {
          const addresses = book.directory.reduce((count, row) => count + row.addresses.length, 0);
          const counts = {
            craft: book.crafts.length,
            category: book.categories.length,
            listing: book.listings.length,
            collection: book.collections.length,
            addresses,
          };
          return (
            <>
              <div className="desk-tabs" role="tablist" aria-label="Catalogue sections">
                {tabs.map((key, index) => (
                  <button
                    type="button"
                    role="tab"
                    key={key}
                    id={'cat-' + key}
                    aria-controls={'catalogue-' + key}
                    aria-selected={tab === key}
                    tabIndex={tab === key ? 0 : -1}
                    onClick={() => {
                      change(key);
                    }}
                    onKeyDown={(event) => {
                      const move =
                        event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? tabs.length - 1
                            : event.key === 'ArrowLeft'
                              ? index - 1
                              : event.key === 'ArrowRight'
                                ? index + 1
                                : null;
                      if (move === null) return;
                      event.preventDefault();
                      const next = tabs[(move + tabs.length) % tabs.length];
                      if (next) {
                        change(next);
                        document.getElementById('cat-' + next)?.focus();
                      }
                    }}
                  >
                    {headings[key]}
                    <span>{counts[key]}</span>
                  </button>
                ))}
              </div>
              {tabs.map((key) => (
                <div
                  key={key}
                  role="tabpanel"
                  hidden={key !== tab}
                  aria-labelledby={'cat-' + key}
                  id={'catalogue-' + key}
                >
                  {tab === key && (
                    <div className="cat-panel" data-tab={key}>
                      {opened && (
                        <Editor
                          key={opened.kind + opened.subject}
                          {...actions}
                          book={book}
                          {...opened}
                          gi={gi}
                          close={() => {
                            open(undefined);
                          }}
                        />
                      )}
                      {counts[key] === 0 ? (
                        <Notice>No {headings[key].toLowerCase()} yet.</Notice>
                      ) : (
                        <Rows
                          book={book}
                          tab={key}
                          gi={gi}
                          edit={(kind, subject) => {
                            open({ kind, subject });
                          }}
                          session={session}
                        />
                      )}
                      {key !== 'addresses' && mayEdit(session, key) && (
                        <NewSubject
                          key={key}
                          {...actions}
                          kind={key}
                          book={book}
                          show={(subject) => {
                            open({ kind: key, subject });
                          }}
                        />
                      )}
                    </div>
                  )}
                </div>
              ))}
            </>
          );
        }}
      />
    </section>
  );
}

function Rows({
  book,
  tab,
  gi,
  edit,
  session,
}: {
  book: Book;
  tab: Tab;
  gi: Registrations | undefined;
  edit: (kind: Kind, subject: string) => void;
  session: Session;
}) {
  const action = (kind: Kind, subject: string) => (
    <Cell label="Actions">
      <Button
        variant="secondary"
        onClick={() => {
          edit(kind, subject);
        }}
      >
        {mayEdit(session, kind) ||
        session.permissions.some((permission) =>
          [
            'catalogue.translation.edit',
            'catalogue.content.edit',
            'catalogue.content.publish',
            'catalogue.publish',
          ].includes(permission),
        )
          ? 'Edit'
          : 'View'}
      </Button>
    </Cell>
  );
  const header = {
    craft: ['Craft', 'Address', ...(gi ? ['GI'] : []), 'In force', 'Draft', 'State', ''],
    category: ['Category', 'Address', 'Pieces listed', 'State', ''],
    listing: ['Listing', 'Title', 'Craft · category', 'State', ''],
    collection: ['Collection', 'Pieces', 'State', ''],
    addresses: ['Address', 'For', 'State', 'Redirects to', 'Since', ''],
  };
  return (
    <div className="cat-sheet" data-gi={Boolean(gi)}>
      <Columns labels={header[tab]} />
      <ul aria-label={headings[tab]}>
        {tab === 'craft' &&
          book.crafts.map((row) => {
            const entry = findEntry(book, 'craft', row.craft);
            return (
              <li className="cat-line" key={row.craft}>
                <Cell label="Craft">
                  <strong>{row.name ?? row.craft}</strong>
                  <code>{row.craft}</code>
                </Cell>
                <Cell label="Address">
                  <code>/crafts/{row.slug}</code>
                </Cell>
                {gi && (
                  <Cell label="GI">
                    <PanelResult
                      data={gi.result}
                      retry={gi.reload}
                      render={(entries) => {
                        const matching = entries.filter((item) => item.craft === row.craft);
                        return matching.length === 0
                          ? '—'
                          : matching.map((item) => (
                              <code key={item.registration}>
                                {item.registrationNumber} · {item.status}
                              </code>
                            ));
                      }}
                    />
                  </Cell>
                )}
                <Cell label="In force">
                  {entry?.published ? 'v' + String(entry.published.version) : '—'}
                </Cell>
                <Cell label="Draft">
                  {entry?.draft ? 'v' + String(entry.draft.version) + ' draft' : '—'}
                </Cell>
                <Cell label="State">
                  <State status={row.name === null ? 'draft' : 'published'} />
                </Cell>
                {action('craft', row.craft)}
              </li>
            );
          })}
        {tab === 'category' &&
          book.categories.map((row) => (
            <li className="cat-line" key={row.category}>
              <Cell label="Category">
                <strong>{row.name ?? row.slug}</strong>
              </Cell>
              <Cell label="Address">
                <code>/categories/{row.slug}</code>
              </Cell>
              <Cell label="Pieces listed">
                {
                  book.listings.filter(
                    (item) =>
                      item.category === row.category && item.status === 'published' && item.piece,
                  ).length
                }
              </Cell>
              <Cell label="State">
                <State status={row.status} />
                {row.retiredReasonCode && <code>{row.retiredReasonCode}</code>}
              </Cell>
              {action('category', row.category)}
            </li>
          ))}
        {tab === 'listing' &&
          book.listings.map((row) => (
            <li className="cat-line" key={row.listing} aria-label={'Listing ' + row.listing}>
              <Cell label="Listing">
                <code>{row.listing}</code>
                <code>{row.piece ?? labelOf(row.kind)}</code>
              </Cell>
              <Cell label="Title">
                <strong>{title(book, 'listing', row.listing)}</strong>
                {row.reviewReasonCode && <code>{row.reviewReasonCode}</code>}
              </Cell>
              <Cell label="Craft · category">
                {title(book, 'craft', row.craft)} · {title(book, 'category', row.category)}
              </Cell>
              <Cell label="State">
                <State status={row.status} />
                {row.unpublishReasonCode && <code>{row.unpublishReasonCode}</code>}
              </Cell>
              {action('listing', row.listing)}
            </li>
          ))}
        {tab === 'collection' &&
          book.collections.map((row) => (
            <li className="cat-line" key={row.collection}>
              <Cell label="Collection">
                <strong>{title(book, 'collection', row.collection)}</strong>
                <code>{row.collection}</code>
              </Cell>
              <Cell label="Pieces">{row.listings.length}</Cell>
              <Cell label="State">
                <State status={row.status} />
              </Cell>
              {action('collection', row.collection)}
            </li>
          ))}
        {tab === 'addresses' &&
          book.directory.flatMap((row) =>
            row.addresses.map((address) => {
              const active = row.slug === address.slug;
              return (
                <li className="cat-line" key={row.kind + '/' + address.slug}>
                  <Cell label="Address">
                    <code>{path[row.kind] + address.slug}</code>
                  </Cell>
                  <Cell label="For">{title(book, row.kind, row.subject)}</Cell>
                  <Cell label="State">
                    <State status={active ? 'current' : row.slug ? 'redirect' : 'inactive'} />
                  </Cell>
                  <Cell label="Redirects to">
                    {!active && row.slug ? <code>{path[row.kind] + row.slug}</code> : '—'}
                  </Cell>
                  <Cell label="Since">
                    <time dateTime={address.issuedAt}>{formatDateTime(address.issuedAt)}</time>
                  </Cell>
                  {action(row.kind, row.subject)}
                </li>
              );
            }),
          )}
      </ul>
    </div>
  );
}

function NewSubject({
  kind,
  book,
  show,
  stepUp,
  refresh,
}: Actions & { kind: Kind; book: Book; show: (subject: string) => void }) {
  const mint = () =>
    kind === 'category' ? uuidV7() : newRef(kind === 'collection' ? 'coll' : kind);
  const [ref, replace] = useState(mint);
  const categories = book.categories.filter((row) => row.status === 'active');
  const submit = useForm(async (data) => {
    const text = (key: string) => value(data, key).trim();
    const subject = kind === 'craft' ? text('craft') || ref : ref;
    if (kind === 'craft')
      await call('createCraft', { craft: subject, slug: text('slug'), name: text('name') });
    if (kind === 'category')
      await call('createCategory', { category: subject, slug: text('slug'), name: text('name') });
    if (kind === 'listing')
      await call('createListing', {
        listing: subject,
        piece: text('piece'),
        category: text('category'),
      });
    if (kind === 'collection') await call('createCollection', { collection: subject });
    replace(mint());
    show(subject);
    refresh();
  }, stepUp);
  return (
    <form
      key={ref}
      onSubmit={submit.submit}
      className="auth-panel cat-create"
      aria-label={'Create a ' + kind}
    >
      <h2>Create a {kind}</h2>
      {submit.feedback && <Notice error>{submit.feedback}</Notice>}
      {kind === 'craft' && (
        <Field
          name="craft"
          label="Craft ID"
          pattern={CRAFT_PATTERN}
          hint="Use the ID on the piece, or leave empty for a new craft."
        />
      )}
      {(kind === 'craft' || kind === 'category') && (
        <>
          <Field
            name="slug"
            label={kind === 'craft' ? 'Address' : 'Category address'}
            required
            pattern={SLUG_PATTERN}
            maxLength={120}
            hint={path[kind] + '…'}
          />
          <Field
            name="name"
            label={kind === 'craft' ? 'Name in English' : 'Category name'}
            required
            maxLength={200}
          />
        </>
      )}
      {kind === 'listing' && (
        <>
          <Field name="piece" label="Piece" required pattern={PIECE_PATTERN} hint="piece_…" />
          {categories.length === 0 ? (
            <Notice>Create a category first.</Notice>
          ) : (
            <Select name="category" label="Category" required>
              {categories.map((row) => (
                <option key={row.category} value={row.category}>
                  {row.name ?? row.slug}
                </option>
              ))}
            </Select>
          )}
        </>
      )}
      <Button
        type="submit"
        disabled={submit.busy || (kind === 'listing' && categories.length === 0)}
      >
        Create {kind}
      </Button>
    </form>
  );
}

type EditorProps = Actions & {
  gi: Registrations | undefined;
  book: Book;
  kind: Kind;
  subject: string;
  close: () => void;
};
function Editor({ kind, subject, book, gi, close, ...actions }: EditorProps) {
  const entry = findEntry(book, kind, subject);
  const listing = book.listings.find((row) => row.listing === subject);
  const collection = book.collections.find((row) => row.collection === subject);
  const category = book.categories.find((row) => row.category === subject);
  const canEdit = mayEdit(actions.session, kind);
  const canPublish = actions.session.permissions.includes('catalogue.publish');
  const load = useCallback(() => call('texts', { kind, subject }), [kind, subject]);
  const texts = usePanel(load);
  const ret = useForm(async (data) => {
    await call('retireCategory', { category: subject, reasonCode: value(data, 'reason') });
    actions.refresh();
  }, actions.stepUp);
  return (
    <section className="cat-editor auth-panel" aria-label={'Details of ' + subject}>
      <header>
        <div>
          <h2>{title(book, kind, subject)}</h2>
          <code>{subject}</code>
        </div>
        <Button variant="secondary" onClick={close}>
          Close
        </Button>
      </header>
      {kind === 'craft' && gi && <CraftRegistrations craft={subject} panel={gi} />}
      {listing && (
        <>
          <div className="cat-facts">
            <div>
              Craft<strong>{title(book, 'craft', listing.craft)}</strong>
            </div>
            <div>
              Category<strong>{title(book, 'category', listing.category)}</strong>
            </div>
            <div>
              State<strong>{listing.status}</strong>
            </div>
          </div>
          {listing.piece && actions.session.permissions.includes('piece.view') && (
            <PieceSummary piece={listing.piece} />
          )}
        </>
      )}
      {collection && (
        <Order key={collection.version} collection={collection} book={book} {...actions} />
      )}
      <PanelResult
        data={texts.result}
        retry={texts.reload}
        render={(rows) => (
          <Words
            rows={rows}
            kind={kind}
            subject={subject}
            {...actions}
            refresh={() => {
              texts.reload();
              actions.refresh();
            }}
          />
        )}
      />
      {canPublish && (listing ?? collection) && (
        <Publication
          key={(listing ?? collection)?.status}
          kind={listing ? 'listing' : 'collection'}
          subject={subject}
          status={(listing ?? collection)?.status ?? 'draft'}
          slug={entry?.slug ?? null}
          codes={book.codes}
          {...actions}
        />
      )}
      {category?.status === 'active' && canEdit && (
        <details>
          <summary>Retire category</summary>
          <form className="cat-inline" onSubmit={ret.submit}>
            {ret.feedback && <Notice error>{ret.feedback}</Notice>}
            <ReasonChoice list={book.codes.category} synthetic={book.codes.synthetic} />
            {book.codes.category.length > 0 && (
              <Button type="submit" disabled={ret.busy}>
                Retire category
              </Button>
            )}
          </form>
        </details>
      )}
      {canEdit && entry?.slug && <Address key={entry.slug} entry={entry} {...actions} />}
    </section>
  );
}

function CraftRegistrations({ craft, panel }: { craft: string; panel: Registrations }) {
  return (
    <section aria-label="GI registrations for this craft" className="grid gap-2">
      <h2>GI registrations</h2>
      <PanelResult
        data={panel.result}
        retry={panel.reload}
        render={(rows) => {
          const matching = rows.filter((row) => row.craft === craft);
          return matching.length === 0 ? (
            <p>No registration recorded for this craft.</p>
          ) : (
            <ul>
              {matching.map((row) => (
                <li key={row.registration}>
                  <strong>{row.giName}</strong> · {row.registrationNumber} · {row.status} ·{' '}
                  {row.registeredOn} – {row.validUntil}
                </li>
              ))}
            </ul>
          );
        }}
      />
    </section>
  );
}

function PieceSummary({ piece }: { piece: string }) {
  const load = useCallback(() => call('piece', { piece }), [piece]);
  const panel = usePanel(load);
  return (
    <PanelResult
      data={panel.result}
      retry={panel.reload}
      render={(row) => (
        <div className="cat-facts">
          <div>
            Piece<code>{row.piece}</code>
          </div>
          <div>
            Shop price
            <strong>{row.shopPriceMinor === null ? 'Not set' : rupees(row.shopPriceMinor)}</strong>
          </div>
          <div>
            Primary photograph<code>{row.primaryAsset ?? 'Not set'}</code>
          </div>
        </div>
      )}
    />
  );
}

const labels: Record<string, string> = {
  name: 'Name',
  summary: 'Summary',
  title: 'Title',
  description_md: 'Description',
  history_md: 'History',
  technique_md: 'Technique',
  identification_md: 'How to recognise a genuine piece',
  gi_context_md: 'Geographical indication',
  care_md: 'Care',
  seo_title: 'Search title',
  seo_description: 'Search description',
};
type Locale = AdminInput<'saveText'>['locale'];
type WordsProps = Actions & { rows: AdminOutput<'texts'>; kind: Kind; subject: string };
function Words(props: WordsProps) {
  const [locale, setLocale] = useState<Locale>('en-IN');
  const { kind, rows, subject } = props;
  const first = TEXT_FIELDS[kind][0];
  return (
    <div className="cat-words">
      <div className="cat-inline">
        <Select
          label="Language"
          value={locale}
          onChange={(event) => {
            setLocale(event.target.value === 'hi-IN' ? 'hi-IN' : 'en-IN');
          }}
        >
          <option value="en-IN">English (en-IN)</option>
          <option value="hi-IN">Hindi (hi-IN)</option>
        </Select>
        <ul aria-label={'Texts of ' + subject}>
          {rows.map((row) => (
            <li key={row.locale + row.state}>
              <span>
                {row.locale} · {row.state} · {row.fields[first]}
              </span>{' '}
              <code>v{row.version}</code>
            </li>
          ))}
        </ul>
      </div>
      {/* Keep both edits on the device while switching languages. Only a saved version resets its fields. */}
      {(['en-IN', 'hi-IN'] as const).map((language) => {
        const mine = rows.filter((row) => row.locale === language);
        const draft = mine.find((row) => row.state === 'draft');
        const published = mine.find((row) => row.state === 'published');
        return (
          <div key={language} hidden={locale !== language}>
            <WriteWords
              key={String(draft?.version) + '-' + String(published?.version)}
              {...props}
              locale={language}
            />
          </div>
        );
      })}
    </div>
  );
}

function WriteWords({
  kind,
  rows,
  subject,
  session,
  locale,
  stepUp,
  refresh,
}: WordsProps & { locale: Locale }) {
  const mine = rows.filter((row) => row.locale === locale);
  const draft = mine.find((row) => row.state === 'draft');
  const published = mine.find((row) => row.state === 'published');
  const current = draft ?? published;
  const fields = TEXT_FIELDS[kind];
  const edit = session.permissions.includes(
    locale === 'en-IN' ? 'catalogue.content.edit' : 'catalogue.translation.edit',
  );
  const [dirty, mark] = useState(false);
  const save = useForm(async (data) => {
    const values: Record<string, string> = {};
    for (const key of fields) {
      const text = value(data, key).trim();
      if (text) values[key] = text;
    }
    await call('saveText', { kind, subject, locale, fields: values });
    refresh();
  }, stepUp);
  const publish = useForm(async () => {
    await call('publishText', { kind, subject, locale });
    refresh();
  }, stepUp);
  return (
    <>
      {draft && published && (
        <details>
          <summary>Published text · v{published.version}</summary>
          {fields.map(
            (key) =>
              published.fields[key] && (
                <p key={key}>
                  <strong>{labels[key]}</strong> {published.fields[key]}
                </p>
              ),
          )}
        </details>
      )}
      <form
        className="cat-fields"
        aria-label={'Save words of ' + subject}
        onSubmit={save.submit}
        onChange={() => {
          mark(true);
        }}
      >
        {fields.map((key, index) => {
          const label = labels[key] ?? key;
          const props = {
            name: key,
            required: index === 0,
            defaultValue: current?.fields[key] ?? '',
            lang: locale,
            readOnly: !edit,
            maxLength: 20000,
          };
          return key.endsWith('_md') || key === 'summary' || key === 'seo_description' ? (
            <label key={key}>
              {label}
              <textarea rows={key === 'summary' ? 2 : 4} {...props} />
            </label>
          ) : (
            <Field key={key} label={label} {...props} />
          );
        })}
        {save.feedback && <Notice error>{save.feedback}</Notice>}
        {edit && (
          <div>
            <Button
              variant="secondary"
              type="submit"
              disabled={save.busy || publish.busy || !dirty}
            >
              Save draft
            </Button>
          </div>
        )}
      </form>
      {draft && session.permissions.includes('catalogue.content.publish') && (
        <form
          className="cat-inline"
          aria-label={'Publish words of ' + subject}
          onSubmit={publish.submit}
        >
          {publish.feedback && <Notice error>{publish.feedback}</Notice>}
          <Button type="submit" disabled={save.busy || publish.busy || dirty}>
            Publish the draft
          </Button>
          {dirty && <small>Save your changes first.</small>}
        </form>
      )}
    </>
  );
}

function Address({ entry, refresh, stepUp }: Actions & { entry: Entry }) {
  const change = useForm(async (data) => {
    await call('changeSlug', {
      namespace: entry.kind,
      subject: entry.subject,
      slug: value(data, 'slug').trim(),
    });
    refresh();
  }, stepUp);
  return (
    <details>
      <summary>Change web address</summary>
      <p>Old addresses stay reserved and redirect to the current address.</p>
      <form className="cat-inline" aria-label="Change web address" onSubmit={change.submit}>
        {change.feedback && <Notice error>{change.feedback}</Notice>}
        <Field
          name="slug"
          required
          pattern={SLUG_PATTERN}
          maxLength={120}
          label="New address"
          defaultValue={entry.slug ?? ''}
          hint={path[entry.kind] + '…'}
        />
        <Button type="submit" disabled={change.busy}>
          Change address
        </Button>
      </form>
    </details>
  );
}
function Publication({
  kind,
  subject,
  slug,
  codes,
  refresh,
  stepUp,
  status,
}: Actions & {
  kind: 'listing' | 'collection';
  subject: string;
  slug: string | null;
  codes: Codes;
  status: Listing['status'];
}) {
  const live = status === 'published';
  const reasons = codes[kind];
  const change = useForm(async (data) => {
    const address = value(data, 'slug').trim();
    const reasonCode = value(data, 'reason');
    if (kind === 'listing') {
      if (live) await call('unpublishListing', { listing: subject, reasonCode });
      else await call('publishListing', { listing: subject, slug: address });
    } else {
      if (live) await call('unpublishCollection', { collection: subject, reasonCode });
      else await call('publishCollection', { collection: subject, slug: address });
    }
    refresh();
  }, stepUp);
  return (
    <form
      className="cat-inline"
      aria-label={(live ? 'Unpublish ' : 'Publish ') + subject}
      onSubmit={change.submit}
    >
      {change.feedback && <Notice error>{change.feedback}</Notice>}
      {live ? (
        <ReasonChoice list={reasons} synthetic={codes.synthetic} />
      ) : (
        <Field
          name="slug"
          label={kind === 'listing' ? 'Page address' : 'Collection address'}
          required
          maxLength={120}
          defaultValue={slug ?? ''}
          pattern={SLUG_PATTERN}
          hint={path[kind] + '…'}
        />
      )}
      {(!live || reasons.length > 0) && (
        <Button type="submit" disabled={change.busy}>
          {live ? 'Unpublish' : 'Publish'}
        </Button>
      )}
    </form>
  );
}

function Order({
  collection,
  book,
  refresh,
  stepUp,
  session,
}: Actions & { collection: Collection; book: Book }) {
  const [items, set] = useState(collection.listings);
  const available = book.listings.filter((row) => !items.includes(row.listing));
  const save = useForm(async () => {
    await call('setCollectionListings', { collection: collection.collection, listings: items });
    refresh();
  }, stepUp);
  const edit = session.permissions.includes('catalogue.edit');
  const move = (index: number, by: number) => {
    const chosen = items[index];
    if (!chosen || index + by < 0 || index + by >= items.length) return;
    const next = items.slice();
    next.splice(index, 1);
    next.splice(index + by, 0, chosen);
    set(next);
  };
  return (
    <form
      className="cat-order"
      aria-label={'Order ' + collection.collection}
      onSubmit={save.submit}
    >
      <h2>Pieces in order</h2>
      <ol>
        {items.map((ref, index) => (
          <li key={ref}>
            <span>
              {index + 1} · {title(book, 'listing', ref)}
              <code>{ref}</code>
            </span>
            {edit && (
              <div className="cat-inline">
                <Button
                  variant="secondary"
                  disabled={index === 0 || save.busy}
                  onClick={() => {
                    move(index, -1);
                  }}
                >
                  Move up
                </Button>
                <Button
                  variant="secondary"
                  disabled={index + 1 === items.length || save.busy}
                  onClick={() => {
                    move(index, 1);
                  }}
                >
                  Move down
                </Button>
                <Button
                  variant="secondary"
                  disabled={save.busy}
                  onClick={() => {
                    set(items.filter((id) => id !== ref));
                  }}
                >
                  Remove
                </Button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {save.feedback && <Notice error>{save.feedback}</Notice>}
      {edit && (
        <div className="cat-inline">
          <Select
            label="Add a listing"
            disabled={save.busy || available.length === 0}
            value=""
            onChange={(event) => {
              if (event.target.value) set([...items, event.target.value]);
            }}
          >
            <option value="">Choose a listing</option>
            {available.map((row) => (
              <option key={row.listing} value={row.listing}>
                {title(book, 'listing', row.listing)} · {row.listing}
              </option>
            ))}
          </Select>
          <Button type="submit" disabled={save.busy}>
            Save order
          </Button>
        </div>
      )}
    </form>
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
