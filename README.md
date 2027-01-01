# EMpulse-test

## Firebase environments

`js/config/firebase.js` selects Firebase by the app URL:

- Local development and `/EMpulse-test/` use `empulse-stageing`.
- Other hosts, including `/EMpulse/`, use `empulse-1c521`.

Deploy the Friends backend and Firestore configuration to staging only with:

```sh
firebase deploy --only functions,firestore:rules,firestore:indexes --project staging
```

The staging project needs the Blaze plan for Cloud Functions. Do not promote a
test build to production until the app's project selection has been verified.