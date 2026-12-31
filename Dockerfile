FROM node:24-alpine
LABEL org.opencontainers.image.source=https://github.com/lapintong/white-rabbit
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server server
COPY client client
ENV DATA_DIR=/data HOST=0.0.0.0 TRUST_PROXY=1 NETWORK_LOCKED=1
RUN mkdir /data && chown node /data && ln -s /usr/local/bin/node /usr/local/bin/whiterabbitserver
USER node
VOLUME /data
EXPOSE 8080 3478/udp
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO /dev/null http://127.0.0.1:8080/api/info || exit 1
CMD ["whiterabbitserver", "--disable-warning=ExperimentalWarning", "server/container.js"]
