# Batch 6 — the office's own sign-in

Built on 3 December 2026. What it is for: the plan, "People sign in to the web app with its own logins".

## What a person can do

- **The admin** gives a person a login (a name like `babu`) and is shown a password to start with,
  once, to hand over in person. The admin can reset a login (and its authenticator, for a lost phone),
  and switch it off or on. Not their own.
- **Each person** signs in with their login name and password. The first time, they must choose their
  own password before any pass is given. From "Your sign-in" they change their password and set up an
  authenticator app (Google or Microsoft Authenticator): from then on, every sign-in also asks for the
  six-digit code the phone shows.

## The rules

1. A password is kept only as a slow salted hash (scrypt). Nobody can see it again, the admin included.
   It is never written in the history or the sign-in log.
2. Every wrong try gets the same answer, whatever was wrong, so a stranger learns nothing.
3. After five wrong tries in a row the login rests for fifteen minutes, even with the right password.
   A right try clears the count.
4. A code works once, for its 30 seconds and the 30 seconds either side (RFC 6238, tested against the
   RFC's own table). The codes and the hashes use only Node's own `crypto`: no library was added.
5. A pass lasts a working day (480 minutes, a setting). Reloading the page signs the person out.
6. Every try, right or wrong, is written in `office.sign_ins`, which only grows.
7. One server serves one office, named in its settings. Sign-in is off unless its key is set. When the
   office joins UOS, the platform signs people in and this is switched off.

## Records and routes

`office.logins`, `office.sign_ins` (migration `20261203150000_logins`).

| Route | Who |
|---|---|
| `POST /signin`, `POST /signin/first` | no pass: before the pass check |
| `GET /logins`, `POST /logins`, `POST /logins/:id/reset`, `POST /logins/:id/switch` | `office.login.manage` (admin) |
| `GET /me/login`, `POST /me/password`, `POST /me/authenticator`, `POST /me/authenticator/confirm` | everyone, for their own login |

## Not in this batch

- A QR picture for the authenticator (needs a QR library): the key is typed in, or opened on the phone.
- Ending a pass early: a switched-off login cannot sign in again, but a pass already given lasts until
  its end (at most a working day). Roles ended take effect at once, as before.
- A limit on tries from one address across many names.
- The first admin's login on a new server: given today by the seeds on a laptop; on a real server it
  needs a small command, to be written with the first deployment.
