# Data-model suite server (infra/test-images/README.md). Test use only.
FROM postgres:16.16-trixie@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3=3.13.5-1 \
      libfaketime=0.9.10+2024-06-05+gba9ed5b2-0.6 \
 && rm -rf /var/lib/apt/lists/*
