import type { Role } from "../types";

export type Permission =
  | "pos"
  | "products.view"
  | "products.edit"
  | "products.cost"
  | "stock.view"
  | "stock.manage"
  | "receipts"
  | "transfer"
  | "inventory"
  | "debts"
  | "analytics"
  | "reports"
  | "users"
  | "settings"
  | "import"
  | "export"
  | "sync"
  | "void_sale";

const ROLE_PERMS: Record<Role, Permission[]> = {
  seller: ["pos", "products.view", "stock.view"],
  warehouse: [
    "products.view",
    "stock.view",
    "stock.manage",
    "receipts",
    "transfer",
    "inventory",
  ],
  accountant: [
    "products.view",
    "products.edit",
    "products.cost",
    "stock.view",
    "receipts",
    "debts",
    "analytics",
    "reports",
    "export",
    "import",
  ],
  director: [
    "pos",
    "products.view",
    "products.edit",
    "products.cost",
    "stock.view",
    "stock.manage",
    "receipts",
    "transfer",
    "inventory",
    "debts",
    "analytics",
    "reports",
    "users",
    "settings",
    "import",
    "export",
    "sync",
    "void_sale",
  ],
};

export function can(role: Role, perm: Permission): boolean {
  return ROLE_PERMS[role].includes(perm);
}

export function permsFor(role: Role): Permission[] {
  return ROLE_PERMS[role];
}
