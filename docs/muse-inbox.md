# Email → flight log inbox (for Muse or any email assistant)

The app never reads email itself. An assistant that can read your email writes flights it finds as a CSV
into the private data repo; the app picks them up on **Import → Email inbox → Refresh**, shows the usual
preview (new / duplicate / conflict), and after you confirm moves the file to `inbox/processed/`.

The app deduplicates, so the assistant does **not** need to know what is already logged. Re-sending the
same flight is harmless.

## Contract

- Repo: your private data repo (e.g. `flight-log-data`), branch: default.
- Path: `inbox/<anything>.csv`, one file per run, e.g. `inbox/2027-01-15-email.csv`. Never edit `inbox/processed/`.
- UTF-8 CSV with a header row. Column order doesn't matter; unknown columns are ignored.

| Column | Required | Format |
|---|---|---|
| `Date` | yes | `YYYY-MM-DD`, **local date at the departure airport** |
| `From` | yes | airport code: `LHR`, `EGLL`, `London (LHR)` or `London / Heathrow (LHR/EGLL)` |
| `To` | yes | same as `From` |
| `Flight number` | no | `BA117` (spaces are fine) |
| `Dep time` | no | local `HH:MM` at departure airport; leave empty if unknown (never `00:00` for unknown) |
| `Arr time` | no | local `HH:MM` at arrival airport (the app works out next-day arrivals) |
| `Airline` | no | `BA`, `BAW`, or `British Airways (BA/BAW)` |
| `Aircraft` | no | `Boeing 787-9 (B789)` or empty |
| `Booking reference` | no | PNR, e.g. `AB12CD` |
| `Status` | no | `cancelled` for cancelled bookings; otherwise empty |
| `Note` | no | e.g. the email subject and date, so you can trace where it came from |

One row per flight segment: a connecting itinerary is several rows.

Example:

```csv
Date,Flight number,From,To,Dep time,Arr time,Airline,Booking reference,Status,Note
2027-02-01,BA117,LHR,JFK,08:20,11:05,BA,AB12CD,,"Email 2027-01-15: Your British Airways booking"
2027-02-10,SQ9001,LHR,SIN,12:00,08:00,SQ,ZX9Y8W,cancelled,"Email 2027-01-20: Booking cancelled"
```

## Prompt to give Muse

> Search my email for flight booking confirmations, itinerary changes and cancellations received since
> <last run date>. For every flight segment, add a row to a new CSV file `inbox/<today>-email.csv` in my
> GitHub repo `<owner>/flight-log-data`, following the format in docs/muse-inbox.md of `<owner>/flight-log`.
> Use local airport dates and times exactly as written in the email. One row per segment; put the email
> subject and date in `Note`. If an email cancels a flight, add the row with `Status` = `cancelled`.
> Don't edit any other file in the repo.
