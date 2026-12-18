FROM alpine:3.23
RUN apk add --no-cache iptables setpriv
COPY blocked.txt /blocked.txt
COPY guard/start.sh /start.sh
ENTRYPOINT ["sh","/start.sh"]
