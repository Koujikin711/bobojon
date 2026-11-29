export type Role = "seller" | "warehouse" | "accountant" | "director";

export type Location = "warehouse" | "shop";

export type PaymentMethod = "cash" | "card" | "debt" | "mixed";

export type PriceMode = "retail" | "wholesale" | "cost";

export interface User {
  id: string;
  login: string;
  name: string;
  role: Role;
  passwordHash: string;
  plainPassword?: string;
  active: boolean;
  createdAt: number;
  updatedAt?: number;
}

export interface Product {
  id: string;
  name: string;
  code?: string;
  unit: string;
  saleUnit?: string;
  costPrice: number;
  wholesalePrice: number;
  retailPrice: number;
  comparePrice?: number;
  qtyWarehouse: number;
  qtyShop: number;
  barcode?: string;
  note?: string;
  active: boolean;
  updatedAt: number;
  createdAt: number;
}

export interface Partner {
  id: string;
  name: string;
  type: "customer" | "supplier";
  phone?: string;
  note?: string;
  balance: number;
  createdAt: number;
  updatedAt?: number;
}

export interface SaleItem {
  productId: string;
  name: string;
  qty: number;
  unit: string;
  price: number;
  costPrice: number;
  location: Location;
}

export interface Sale {
  id: string;
  number: number;
  items: SaleItem[];
  subtotal: number;
  discount: number;
  total: number;
  costTotal: number;
  profit: number;
  paymentMethod: PaymentMethod;
  cashAmount: number;
  cardAmount: number;
  debtAmount: number;
  partnerId?: string;
  partnerName?: string;
  userId: string;
  userName: string;
  note?: string;
  createdAt: number;
  voided?: boolean;
}

export interface StockMove {
  id: string;
  type: "receipt" | "transfer" | "sale" | "sale_void" | "receipt_void" | "inventory" | "writeoff" | "adjust";
  productId: string;
  productName: string;
  from?: Location | null;
  to?: Location | null;
  qty: number;
  costPrice?: number;
  docId?: string;
  userId: string;
  userName: string;
  note?: string;
  createdAt: number;
}

export interface ReceiptDoc {
  id: string;
  number: number;
  supplierId?: string;
  supplierName?: string;
  items: Array<{
    productId: string;
    name: string;
    qty: number;
    costPrice: number;
    location: Location;
  }>;
  totalCost: number;
  paidAmount: number;
  debtAmount: number;
  userId: string;
  userName: string;
  note?: string;
  createdAt: number;
  updatedAt?: number;
  voided?: boolean;
  voidedAt?: number;
  voidedBy?: string;
}

export interface InventorySession {
  id: string;
  location: Location;
  status: "open" | "closed";
  lines: Array<{
    productId: string;
    name: string;
    expected: number;
    counted: number | null;
    diff: number;
  }>;
  userId: string;
  userName: string;
  note?: string;
  createdAt: number;
  closedAt?: number;
}

export interface DebtTx {
  id: string;
  partnerId: string;
  partnerName: string;
  kind: "sale_debt" | "receipt_debt" | "payment_in" | "payment_out" | "adjust";
  amount: number;
  relatedDocId?: string;
  note?: string;
  userId: string;
  userName: string;
  createdAt: number;
}

export interface AppSettings {
  id: "main";
  shopName: string;
  currency: string;
  cashRegisterId: string;
  syncUrl: string;
  syncEnabled: boolean;
  receiptFooter: string;
  lastSaleNumber: number;
  lastReceiptNumber: number;
  revisedAt: number;
  /** Если ноутбук владельца стал сервером — его интернет-туннель (*.trycloudflare.com) и LAN URL */
  isShopServer?: boolean;
  tunnelUrl?: string;
  wanUrl?: string;
  lanServerUrl?: string;
  lanAddresses?: string[];
  serverSwitchedAt?: number;
}

export interface AuditLog {
  id: string;
  action: string;
  detail?: string;
  userId: string;
  userName: string;
  createdAt: number;
}

export const ROLE_LABELS: Record<Role, string> = {
  seller: "Продавец",
  warehouse: "Завсклад",
  accountant: "Бухгалтер",
  director: "Директор",
};

export const LOCATION_LABELS: Record<Location, string> = {
  warehouse: "Склад",
  shop: "Дукон",
};
