# Legacy mongo shell 3.6.23, runs the MongoDB suites (decision 0004). Test use only.
FROM mongo:3.6@sha256:146c1fd999a660e697aac40bc6da842b005c7868232eb0b7d8996c8f3545b05d
RUN apt-get update \
 && apt-get install -y --no-install-recommends libfaketime=0.9.6-4 \
 && rm -rf /var/lib/apt/lists/*
