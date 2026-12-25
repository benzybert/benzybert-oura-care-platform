// Why Google or Oura refused us, as one word in the server log. Only the standard's own words are written,
// whatever the answer holds: a wrong secret reads "invalid_client", a wrong address "redirect_uri_mismatch".
const WORDS = ['invalid_client', 'invalid_grant', 'invalid_request', 'invalid_scope', 'redirect_uri_mismatch', 'unauthorized_client', 'unsupported_grant_type'];

module.exports = async function refused(service, response) {
  let word;
  try { word = (await response.json()).error; } catch { /* not JSON */ }
  console.error(`today ${service} refused`, response.status, WORDS.includes(word) ? word : 'other');
};
