import type { Metadata } from 'next';
import { VerifyForm } from '../../../components/verify-form';
import { readOrNull } from '../../../lib/api';

export const metadata: Metadata = { title: 'Verify a tag' };

/** Verify.dc.html, entering a code (README §8, 07). The sample is a listed piece's real code. */
export default async function Verify() {
  const home = await readOrNull('home', {});
  return <VerifyForm sample={home?.sampleCode ?? null} />;
}
