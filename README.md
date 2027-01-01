# EMpulse-test

## Firebase environments

`js/config/firebase.js` selects Firebase by the app URL:

- Local development and `/EMpulse-test/` use `empulse-stageing`.
- Other hosts, including `/EMpulse/`, use `empulse-1c521`.

Deploy the Friends backend and Firestore configuration to staging with:

```sh
firebase deploy --only functions,firestore:rules,firestore:indexes --project staging
```

The staging project needs the Blaze plan for Cloud Functions.

## Production release

The **Push test naar productie** workflow promotes only from `main`. It first
deploys Functions, Firestore rules, and indexes to `empulse-1c521`, then
synchronizes the app files to `EdithCallens/EMpulse`; GitHub Pages publishes
the resulting production commit. The workflow requires typing `empulse-1c521`
as confirmation and uses the `production` GitHub environment. It does not
copy staging user data into production.

Before the first release, configure:

- A `production` GitHub environment with a required reviewer.
- Blaze billing enabled for `empulse-1c521`, so the Friends Cloud Functions can
  be deployed.
- Repository variables `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_SERVICE_ACCOUNT`.
  Configure Google Workload Identity Federation to trust only this repository
  and the `refs/heads/main` branch, and grant the service account the Firebase
  and Cloud Functions deployment permissions it needs in `empulse-1c521`.
- The `PROD_REPO_TOKEN` repository secret, with permission to push to
  `EdithCallens/EMpulse`.

To release, run the workflow manually from `main`, enter `empulse-1c521`, and
review the production environment approval. Production deployment is separate
from copying test data; Friends test users, friendships, and feed activity are
not promoted.