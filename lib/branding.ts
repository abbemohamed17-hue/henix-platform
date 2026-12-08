/** How a branch is named everywhere. The mill is the production base; other branches only sell. */
export function branchTitle(b: { name: string; kind: string }) {
  return b.kind === "mill" ? `Henix ${b.name} Base` : `Henix ${b.name} Sales`;
}
export function branchShort(b: { name: string; kind: string }) {
  return b.kind === "mill" ? `${b.name} Base` : `${b.name} Sales`;
}
export function branchRole(b: { kind: string }) {
  return b.kind === "mill" ? "Production base · mill, suppliers, sales" : "Sales branch · counter, orders, delivery";
}
