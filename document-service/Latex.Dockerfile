FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
RUN apt-get update && apt-get install -y --no-install-recommends \
    texlive-latex-base texlive-latex-recommended texlive-latex-extra lmodern \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o node -g node -m 0755 /run/latex
RUN apt-get update && apt-get install -y --no-install-recommends cm-super \
    && rm -rf /var/lib/apt/lists/*
COPY document-service/latex-worker.mjs /app/latex-worker.mjs
USER node
CMD ["node", "/app/latex-worker.mjs"]
