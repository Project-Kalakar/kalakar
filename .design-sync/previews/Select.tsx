import { Button, Select } from '@kalakar/ui';

export function Basic() {
  return (
    <div className="max-w-sm">
      <Select label="Decision" name="decision">
        <option value="granted">Granted</option>
        <option value="withdrawn">Withdrawn</option>
      </Select>
    </div>
  );
}

export function WithDefault() {
  return (
    <div className="max-w-sm">
      <Select label="Language shown" name="locale" defaultValue="hi-IN">
        <option value="hi-IN">Hindi</option>
        <option value="en-IN">English</option>
      </Select>
    </div>
  );
}

export function InAForm() {
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
      }}
    >
      <Select label="New status" name="status" defaultValue="active">
        <option value="active">Active</option>
        <option value="paused">Paused</option>
        <option value="retired">Retired</option>
        <option value="suspended">Suspended</option>
      </Select>
      <Button type="submit">Save status</Button>
    </form>
  );
}
