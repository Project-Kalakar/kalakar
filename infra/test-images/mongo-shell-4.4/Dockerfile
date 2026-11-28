# Legacy mongo shell 4.4.30, applies the MongoDB schemas (decision 0004). Test use only.
FROM mongo:4.4@sha256:4be76f674fc4b27859816811b8baa3c51830eb1dbf4ca81a51e26b79edd662ef
RUN apt-get update \
 && apt-get install -y --no-install-recommends libfaketime=0.9.7-3ubuntu1 \
 && rm -rf /var/lib/apt/lists/*
