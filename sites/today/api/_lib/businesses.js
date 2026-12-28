// What each business gets: which numbers its therapists see, and which parts of today they can use. A business is a
// row in clinics with a type. The admin's own clinic has none, and gets everything.
const { MEASURES } = require('./agreement');

const PARTS = ['message_rules']; // each is also a switch in features.js, and both have to be on
const ALL = [...MEASURES, ...PARTS];

/* An unknown id counts for nothing, so what the agreement can't name is never handed out. */
const known = (gets) => (gets === null ? ALL : ALL.filter((id) => gets.includes(id)));
async function getsOf(sql, clinicId) {
  const [row] = await sql`select type, gets from clinics where id = ${clinicId}`;
  if (!row) return [];
  return row.type === null ? ALL : known(row.gets ?? []);
}
const measuresOf = async (sql, clinicId) => { const gets = await getsOf(sql, clinicId); return MEASURES.filter((id) => gets.includes(id)); };

module.exports = { PARTS, ALL, known, getsOf, measuresOf };
