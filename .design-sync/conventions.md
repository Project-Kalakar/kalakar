# Kalakar: read this first

These are the four shared controls of Kalakar's admin console (`@kalakar/ui`: `Button`, `Field`,
`Select`, `Notice`) in the console's current look: dark green, warm grey, plain. There is no brand
typeface and no colour tokens yet.

## Setup

- No provider or wrapper. Load `components/bundle.css` and `components/bundle.js` as "Loading" below
  says; the controls are then on `window.KalakarUI`.
- The stylesheet is global, not scoped. It is a Tailwind v4 build: its reset strips default margins,
  heading sizes, list and button styles. Its base rules give the page text `#222e28` on `#f5f5f0`,
  the font Inter, then Segoe UI, then the system font (Inter is not shipped, so the system font shows);
  every `input`, `select` and `textarea` a 1px `#cdd5cc` border, 6px corners and white background;
  a 2px `#52754f` focus ring; tables row borders and a `#f0f3ee` header row. Plain elements therefore
  look right without classes.
- `Field` and `Select` draw their own label: pass `label`, never wrap them in a `<label>`. `Field` takes
  no children (everything else goes to its `<input>`). `Select` takes `<option>` children.
- `Button` is `type="button"` unless told otherwise: in a form, set `type="submit"`. Variants:
  `primary` (default, the main action), `secondary`, `danger` (reject, remove).
- `Notice` is a green status message; `error` makes it red and an alert. It also states empty lists.

## Styling: compiled Tailwind classes only

`components/bundle.css` holds only the classes the console uses. A class that is not in it does
nothing: use one of these, or an inline `style`.

| Family | Classes |
|---|---|
| Layout | `flex` `flex-wrap` `grid` `inline-flex` `items-center` `items-end` `justify-between` `justify-center` `self-end` `justify-self-start` `mx-auto` `w-full` `hidden` `sr-only` |
| Gap | `gap-1` `gap-1.5` `gap-2` `gap-2.5` `gap-3` `gap-4` `gap-5` `gap-x-3` `gap-x-4` `gap-y-1` |
| Columns | `sm:grid-cols-2` `sm:grid-cols-3` `sm:grid-cols-4` `lg:grid-cols-3` `sm:col-span-2` |
| Width | `max-w-sm` `max-w-md` `max-w-lg` `max-w-2xl` `max-w-3xl` `max-w-7xl` |
| Space | `p-4` `p-5` `p-6` `px-3` `px-4` `px-5` `py-2` `py-3` `py-4` `py-7` `py-10` `sm:p-8` `sm:px-9` `mt-2` `mt-3` `my-3` `ml-1` `ml-2` |
| Text | `text-xs` `text-sm` `text-xl` `text-2xl` `font-medium` `font-semibold` `font-mono` `tracking-tight` `break-words` `underline` `underline-offset-4` |
| Colour | `text-[#263e33]` green, `text-[#57665d]` muted, `text-[#9b392d]` danger, `text-white`, `bg-white`, `bg-[#f4f6f2]`, `bg-[#eef3ed]` pale green, `bg-[#fdf0ed]` pale red, `bg-[#263e33]` green |
| Border | `border` `border-b` `border-l` `rounded` `rounded-md` `border-[#dce1d8]` `border-[#e1e7df]` `divide-y` `divide-[#e1e7df]` |
| Panel | `auth-panel`: a white card, 1px `#dce1d8` border, 12px corners, soft shadow |

## Where the truth is

- `components/bundle.css`: the whole stylesheet. Search it before using a class.
- `components/index.d.ts` and `components/<Name>/README.md`: each control's props.
- `tokens.json` and `tokens.css` hold Tailwind's scale only (text sizes, the 0.25rem spacing unit,
  `radius-md`); the colours are the classes above.

## Example

```jsx
const { Button, Notice, Select } = window.KalakarUI;

function ChangeStatus() {
  return (
    <section className="auth-panel grid max-w-2xl gap-3 p-6">
      <h2 className="text-xl font-semibold tracking-tight">Change status</h2>
      <Notice>Status saved.</Notice>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => e.preventDefault()}>
        <Select label="New status" name="status" defaultValue="active">
          <option value="active">Active</option>
          <option value="paused">Paused</option>
        </Select>
        <Button type="submit">Save status</Button>
      </form>
    </section>
  );
}
```
