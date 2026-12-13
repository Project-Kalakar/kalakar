# 0077 · The integration job may run for 25 minutes

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Changes:** decision 0045 (15 minutes for each of `ci`'s two jobs)

The integration job took 10 of its 15 minutes in session 14 and 12 at run 100. Each service built in stage 2 adds
its own suite, and a job that runs out of time fails for nothing.

- **The limit of that job is 25 minutes.** The other job keeps 15 (it takes about 5).
- **It costs nothing by itself:** GitHub counts the minutes used, not the limit.
- **Not chosen:** a third job for the browser journey. It would finish sooner and use about three more minutes of
  every push, because each job installs and builds again. Worth it if the wait ever matters.
