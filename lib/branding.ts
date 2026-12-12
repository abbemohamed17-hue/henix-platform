/** How a branch is named everywhere. The mill is the production base; other branches only sell. */
export function branchTitle(b: { name: string; kind: string }, company = "Henix") {
  return b.kind === "mill" ? `${company} ${b.name} Base` : `${company} ${b.name} Sales`;
}
export function branchShort(b: { name: string; kind: string }) {
  return b.kind === "mill" ? `${b.name} Base` : `${b.name} Sales`;
}
export function branchRole(b: { kind: string }) {
  return b.kind === "mill" ? "Production base · mill, suppliers, sales" : "Sales branch · counter, orders, delivery";
}
