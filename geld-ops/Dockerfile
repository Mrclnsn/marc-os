FROM alpine:3.22

RUN apk add --no-cache bash coreutils curl jq tzdata

COPY scheduler.sh /ops/scheduler.sh
RUN chmod +x /ops/scheduler.sh

# De taken staan alleen-lezen in geld-ops/jobs, zodat ze zonder opnieuw bouwen kunnen wijzigen.
CMD ["/ops/scheduler.sh"]
