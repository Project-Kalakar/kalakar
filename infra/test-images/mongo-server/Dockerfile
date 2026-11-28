# Data-model suite server: MongoDB 8.0.38 (infra/test-images/README.md). Test use only.
FROM mongo:8.0@sha256:479e85ced54ffb8a40dade1dcde2da2a9ae858515b9415e9cc54bfb8f0575d01
RUN apt-get update \
 && apt-get install -y --no-install-recommends libfaketime=0.9.10-2.1 \
 && rm -rf /var/lib/apt/lists/*
