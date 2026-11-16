/**
 * The landing page's "platform in numbers" band. Every number is a rule the platform enforces, read
 * from the same constants the product uses, never a user count or a marketing statistic. The order
 * matches `landing.facts.items` in the dictionary.
 */
export function landingFacts(input: { scopes: readonly string[]; minCohort: number; windows: readonly number[] }): number[] {
  return [
    0, // shared by default
    input.scopes.length, // separate consents
    input.minCohort, // people before an organization sees a group mean
    Math.max(...input.windows), // days at most in a doctor link
  ];
}
