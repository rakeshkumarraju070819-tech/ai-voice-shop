/** All money values are integer PAISE (100 paise = 1 rupee). */

export interface StoreInfo {
  storeName: string;
  storeAddress: string;
  storeDescription: string;
}

export interface UserPreferences {
  spokenLanguage: 'telugu' | 'english' | 'both';
  assistantSpeed: 'slow' | 'normal';
  voiceEnabled: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  createdAt?: string;
  storeInfo?: StoreInfo;
  preferences?: UserPreferences;
}

export interface Customer {
  id: string;
  name: string;
  totalOutstandingDebt: number;
  creditBalance?: number;
  totalCreditPurchases?: number;
  totalPayments?: number;
  transactionCount?: number;
  lastTransactionAt?: string | null;
  createdAt?: string;
}

export interface Product {
  id: string;
  name: string;
  unit: string;
  sellingPrice: number;
  availableStock: number | null;
}

export interface TxItem {
  productId: string | null;
  productName: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  itemTotal: number;
}

export interface Transaction {
  id: string;
  customerId: string;
  customerName: string;
  items: TxItem[];
  totalAmount: number;
  transactionType: 'credit' | 'payment';
  status: 'completed';
  createdAt: string;
}

export interface CustomerDetail extends Customer {
  reconciled: boolean;
  transactions: Transaction[];
}

export interface PendingTransaction {
  id: string;
  customerId: string | null;
  customerName: string;
  isNewCustomer: boolean;
  transactionType?: 'credit' | 'payment';
  items: TxItem[];
  totalAmount: number;
  previousDebt?: number;
  remainingDebt?: number;
  excessCredit?: number;
  stockWarnings: string[];
  status: string;
  expiresAt: string;
}

export interface DashboardSummary {
  totalCustomers: number;
  totalOutstandingDebt: number;
  totalProducts: number;
  totalStockValue: number;
  todaysTransactionCount: number;
  todaysCreditCount: number;
  todaysCreditAmount: number;
  monthlyTransactionCount: number;
  recentTransactions: Transaction[];
}

export type VoiceStatus =
  | 'idle'
  | 'checking_backend'
  | 'authenticating'
  | 'connecting_gemini'
  | 'connected'
  | 'listening'
  | 'processing'
  | 'speaking'
  | 'connection_lost'
  | 'reconnecting'
  | 'ended'
  | 'error';
export type AgentState = 'idle' | 'listening' | 'userSpeaking' | 'thinking' | 'speaking';
export interface ChatMessage { id: string; role: 'user' | 'assistant'; text: string; done: boolean }
