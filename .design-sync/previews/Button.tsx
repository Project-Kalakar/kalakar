import { Button } from '@kalakar/ui';

export function Variants() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button>Approve as artisan</Button>
      <Button variant="secondary">Sign out</Button>
      <Button variant="danger">Reject applicant</Button>
    </div>
  );
}

export function Disabled() {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled>Save status</Button>
      <Button variant="secondary" disabled>
        Sign out
      </Button>
      <Button variant="danger" disabled>
        Reject applicant
      </Button>
    </div>
  );
}

export function SectionBar() {
  return (
    <nav className="flex flex-wrap gap-2" aria-label="Admin sections">
      <Button aria-current="page">Artisans</Button>
      <Button variant="secondary">Pictures</Button>
      <Button variant="secondary">Approvals</Button>
      <Button variant="secondary">Audit trail</Button>
    </nav>
  );
}
