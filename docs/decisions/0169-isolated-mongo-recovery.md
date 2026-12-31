# 0169 · Restore all five synthetic MongoDB archives on an empty server

31 December 2026 · Codex · **To be confirmed** · 4.04, §B13, 0052, 0123 and 0126

The earlier test restored one marker per database under different names
on the running source. A list of five valid checksum entries could also
repeat the same file and omit another. Reproduced this with a disposable
set. Counting lines cannot establish coverage.

Keep the change inside the offline backup probe. Calculate the expected
checksum list from the five fixed archive names in the publisher’s order.
Compare it byte for byte with the manifest. Reject missing, extra, linked,
changed and swapped files and a repeated entry. Only test copies are
altered. Finish all five decryptions in private temporary storage before
starting the recovery server.

Write two distinguishable records, a unique index and a collection
validator in each database. After the backup, change both records and add
a third in every source database. Verify those writes and stop the source.
Use another data directory and port and require an empty application
inventory. Restore the original namespaces with errors fatal. Check the
exact database and collection names, original records, unique index and
validator. No later write should appear.

This exercise uses two successive local servers inside one networkless
test container. The manifest can detect mistakes within the set. It
provides no independent proof of origin. The logical dumps do not give
a common recovery instant. Keep 4.03 and 4.04 open for the independent
off-site copy, deployment drill and signed operations record. No Atlas
access, production code change, timer, retention or key decision.
