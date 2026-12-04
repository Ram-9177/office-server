import dotenv from 'dotenv';

// Every test file gets the settings of this machine's .env, the way the server and the db: commands do.
// A name that is already set stays as it is.
dotenv.config({ quiet: true });
