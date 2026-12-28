// Personal links, shared by the sign-in and the invite page. The secret is after the # in the link, so it
// never reaches a server log, and the database keeps only its hash.
const open = (sql) => sql`used_at is null and cancelled_at is null and expires_at > now()`;

const find = async (sql, tokenHash) => (await sql`select * from invites where token_hash = ${tokenHash} and ${open(sql)}`)[0] ?? null;

/* The person who opened the link is signed in now. Until they agree, opening it again with another account moves it.
   Whoever made the link can't take it: opening it to see how it looks must not use it up. */
const claim = async (sql, tokenHash, userId) => (await sql`update invites set claimed_by = ${userId} where token_hash = ${tokenHash} and invited_by <> ${userId} and ${open(sql)} returning id`)[0] ?? null;

module.exports = { open, find, claim };
