import { runAlone } from '@kalakar/contracts';
import { verifyRestored } from './application/verify.js';
import { PROVENANCE } from './module.js';

if (process.argv[2] === '--verify-restored') {
  try {
    await verifyRestored(process.env, process.argv[3], (event, fields) => {
      process.stderr.write(JSON.stringify({ level: 'alarm', event, ...fields }) + '\n');
    });
    process.stdout.write('Provenance restore verified\n');
  } catch {
    process.stderr.write(
      'Provenance restore check failed. Inspect the verification register and restore settings.\n',
    );
    process.exitCode = 1;
  }
} else {
  await runAlone(PROVENANCE);
}
