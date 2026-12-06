# Putting CloudFront in front of the office (live and staging)

CloudFront is Amazon's edge network. People reach `office.smru.edu.in` through it; it keeps the app's
files close to them, stops floods before they reach the server, and only CloudFront may talk to the
server. Do these steps after GO_LIVE.md works on its own (the site answers on HTTPS through nginx).

Nothing here goes in Git: the origin secret lives only in the CloudFront console and in
`/etc/nginx/snippets/office-origin-check.conf` on the server.

## 1. The origin keeps its own certificate

CloudFront talks to the server over HTTPS. Give the server its own name, for example
`origin.office.smru.edu.in` (an A record to the server's address), and add it to certbot:

```
sudo certbot --nginx -d office.smru.edu.in -d origin.office.smru.edu.in --expand
```

Add `origin.office.smru.edu.in` to the `server_name` line of `/etc/nginx/sites-available/office`.

## 2. A certificate for CloudFront

In AWS Certificate Manager, **region us-east-1 (N. Virginia)** — CloudFront reads certificates only
from there — request a public certificate for `office.smru.edu.in` (and `staging.office.smru.edu.in`).
Validate it by DNS: add the CNAME record ACM shows.

## 3. The distribution

CloudFront → Create distribution:

| Setting | Value |
|---|---|
| Origin domain | `origin.office.smru.edu.in` |
| Protocol | HTTPS only, TLS 1.2 |
| Origin response timeout | 60 seconds (the most without asking AWS). Deep research can run longer: ask AWS Support for 180 |
| Custom header | Name `X-Origin-Verify`, value: a long random string (`openssl rand -hex 32`), kept only here and in step 4 |
| Viewer protocol | Redirect HTTP to HTTPS |
| Alternate domain name | `office.smru.edu.in` |
| Certificate | the one from step 2 |
| Security policy | TLSv1.2_2021 |
| Default root object | leave empty (nginx answers `/`) |

Behaviours, in this order:

| Path | Methods | Cache policy | Origin request policy |
|---|---|---|---|
| `/api/*` | GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE | CachingDisabled | AllViewerExceptHostHeader |
| `/assets/*` | GET, HEAD | CachingOptimized | none |
| Default (`*`) | GET, HEAD | UseOriginCacheControlHeaders | none |

`/api/*` must never be cached: the server sends `private, no-store`, and CachingDisabled makes sure.
The app's files under `/assets/` have a fingerprint in their names, so they may be kept a year.
The page itself (`/`) says `no-cache`, so a new release shows at once.

Response headers policy: none. nginx already sends the security headers (step 6 of GO_LIVE.md) and
CloudFront passes them on.

## 4. Only CloudFront may reach the server

On the server, once the distribution answers:

```
sudo cp deploy/nginx-origin-check.conf.example /etc/nginx/snippets/office-origin-check.conf
sudo nano /etc/nginx/snippets/office-origin-check.conf    # put the secret from step 3 in it
sudo chmod 600 /etc/nginx/snippets/office-origin-check.conf
```

In `/etc/nginx/sites-available/office`, add `include snippets/office-origin-check.conf;` under
`listen 443 ssl;` (the block certbot made; never the port 80 block), then `sudo nginx -t && sudo systemctl reload nginx`.

In the EC2 security group, change the HTTPS (443) rule's source from `0.0.0.0/0` to the managed
prefix list **com.amazonaws.global.cloudfront.origin-facing**. Leave port 80 open to all: nginx only
redirects there, and certbot needs it to renew the origin's certificate. SSH only from your own address.

## 5. Tell the server how many proxies stand in front

In `/srv/office/office-server/.env`:

```
OFFICE_PROXIES=2
```

(CloudFront, then nginx.) The sign-in limit counts by the person's real address; with the wrong number
everyone shares one address and the limit locks the whole office out. Then
`sudo systemctl restart office-server`.

## 6. Point the name at CloudFront

In DNS, make `office.smru.edu.in` a CNAME to the distribution's `dxxxx.cloudfront.net` name.

## 7. Optional: AWS WAF

Attach a web ACL with the AWS managed rule groups *Core rule set* and *Known bad inputs*, and a
rate-based rule of 2,000 requests per 5 minutes per address. The app has its own limits; WAF stops a
flood before it costs the server anything. It costs about US$ 6 a month plus requests.

## 8. Check it

```
curl -sI https://office.smru.edu.in/ | grep -iE 'x-cache|content-security|strict-transport'
curl -sI https://office.smru.edu.in/api/health            # 200, x-cache: Miss from cloudfront
curl -sI https://origin.office.smru.edu.in/api/health      # from your laptop: no answer (security group)
```

Then sign in twice from two browsers, sign out in one, and see the other asked to sign in again.

## Staging

The same steps with `staging.office.smru.edu.in`, `origin-staging.office.smru.edu.in`, its own secret,
and `nginx-staging.conf`. Staging keeps `X-Robots-Tag: noindex`.
