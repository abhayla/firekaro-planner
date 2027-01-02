/**
 * A property that is not the home: sold when work stops, or kept for its rent. The two are never
 * counted together. Rules: docs/adr/0011-let-property-sell-or-keep.md.
 */
import type { Household, Investment, OtherIncomeLine } from "@/types/household";

export type SellOrKeep = "Sell" | "Keep";

/** The link of a rent that comes from none of the listed properties, such as a room at home. */
export const NOT_A_LISTED_PROPERTY = "none";

export const isAskedProperty = (i: Investment): boolean =>
  i.type === "RealEstate" && i.realEstateRole !== "PrimaryResidence";

export const askedProperties = (investments: readonly Investment[]): Investment[] =>
  investments.filter((i) => isAskedProperty(i) && i.value > 0);

/** Money the plan can spend: never the home, and never a property kept for its rent. */
export const isSpendable = (i: Investment, assumed: SellOrKeep): boolean =>
  i.type !== "RealEstate" ||
  (i.realEstateRole !== "PrimaryResidence" && (i.whenYouStop ?? assumed) === "Sell");

/**
 * The property a rent comes from: the one it is linked to, or the only one listed. Null where it
 * comes from none, `undefined` where there are several and it does not say which.
 */
export function rentProperty(
  line: OtherIncomeLine,
  properties: readonly Investment[],
): Investment | null | undefined {
  if (line.sourceEntityId === NOT_A_LISTED_PROPERTY) return null;
  const linked = properties.find((p) => p.id === line.sourceEntityId);
  if (linked) return linked;
  if (properties.length === 0) return null;
  return properties.length === 1 ? properties[0]! : undefined;
}

/** Whether this rent still comes in once work stops. */
export function rentContinues(
  line: OtherIncomeLine,
  investments: readonly Investment[],
  assumed: SellOrKeep,
): boolean {
  const property = rentProperty(line, askedProperties(investments));
  if (property === null) return true;
  return (property?.whenYouStop ?? assumed) === "Keep";
}

/** Whether something is still unanswered, so the plan has to assume it. */
export function hasOpenPropertyQuestion(household: Household): boolean {
  const properties = askedProperties(household.investments);
  if (properties.some((p) => !p.whenYouStop)) return true;
  return household.otherIncome.some((o) => o.type === "Rental" && rentProperty(o, properties) === undefined);
}

/**
 * What a screen says was taken for anything unanswered, naming the properties. Null where nothing
 * is open.
 */
export function propertyAssumptionText(household: Household, assumed: SellOrKeep): string | null {
  const properties = askedProperties(household.investments);
  const open = properties.filter((p) => !p.whenYouStop);
  if (open.length > 0) {
    const names = propertyNames(open);
    return assumed === "Sell"
      ? `This assumes you sell ${names} when you stop working, and the rent from ${open.length === 1 ? "it" : "them"} stops.`
      : `This assumes you keep ${names} and live partly on the rent.`;
  }
  const unlinked = household.otherIncome.some((o) => o.type === "Rental" && rentProperty(o, properties) === undefined);
  if (!unlinked) return null;
  return assumed === "Sell"
    ? "A rent does not say which property it is from, so it is not counted after you stop working."
    : "A rent does not say which property it is from. It is counted after you stop working.";
}

export const propertyNames = (properties: readonly Investment[]): string =>
  properties.map((p) => p.label || "your property").join(" and ");
