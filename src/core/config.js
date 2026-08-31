import "dotenv/config";

// Reads the .env into one object. A missing var fails here, not later with a cryptic error.

// Read a var, or stop now with a fix-it message (a missing token is the #1 first-run issue).
function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name} in your .env file. Copy .env.example to .env and fill it in.`);
  }
  return value;
}

export const config = {
  token: required("TOKEN"),
};
