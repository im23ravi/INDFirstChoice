import { type ChangeEvent, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Menu,
  TicketPercent,
  PackagePlus,
  Handshake,
  Boxes,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPlus,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderTree,
  Globe,
  Headphones,
  ImagePlus,
  LayoutDashboard,
  Lock,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Package,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Truck,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { PaymentMode } from '../lib/gateways.ts';
import type {
  Banner,
  Brand,
  Category,
  CmsPage,
  Coupon,
  Order,
  Product,
  ProductVariant,
  Quotation,
  Review,
  SiteSettings,
  SupportTicket,
  UserProfile,
} from '../types.ts';
import { authFetch, setInMemoryAdminToken, setTwoFactorProof } from '../lib/firebase.ts';
import { AdminSecurityPanel } from '../components/AdminSecurityPanel.tsx';
import { AdminAdsPanel } from '../components/AdminAdsPanel.tsx';
import { AdminPagesPanel } from '../components/AdminPagesPanel.tsx';
import { canPayBalance, isAdvanceOrder } from '../utils/advance.ts';
import { POLICY_CONTACT_DEFAULTS } from '../utils/page-text.ts';
import { attributionLabel } from '../utils/ads.ts';
import { AdminWhatsAppLoginPanel } from '../components/AdminWhatsAppLoginPanel.tsx';
import { AdminOrderDetails } from '../components/AdminOrderDetails.tsx';
import { StateSelect } from '../components/StateSelect.tsx';
import { formatINR, priceLabel, unitPrice } from '../utils/format.ts';
import { INDIAN_STATES, parseOrderMetaNotes } from '../utils/challan.ts';

async function readImageFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 900;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => resolve(String(reader.result));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Unable to read image file'));
    reader.readAsDataURL(file);
  });
}

interface AdminDashboardData {
  kpis: {
    totalSales: number;
    totalOrders: number;
    pendingOrders: number;
    deliveredOrders: number;
    returnOrders: number;
    totalRevenue: number;
    awaitingPaymentAmount: number;
    grossProfit: number;
    lowStockCount: number;
    paidOnlineRevenue: number;
    codPendingAmount: number;
    balancePendingAmount: number;
    codSettledAmount: number;
  };
  orders: Order[];
  products: Product[];
  categories: Category[];
  brands: Brand[];
  quotations: Quotation[];
  coupons: Coupon[];
  banners: Banner[];
  cmsPages: CmsPage[];
  reviews: Review[];
  tickets: SupportTicket[];
  users: UserProfile[];
  stockAdjustments: Array<{ id: number; sku: string; delta: number; reason: string; warehouse: string; performedBy: string; createdAt: string }>;
  auditLogs: Array<{ id: number; actorEmail: string; action: string; entityType: string; entityId: string; details: string; createdAt: string }>;
  settings: SiteSettings;
  integrations: { razorpayConfigured: boolean; phonePeConfigured: boolean; razorpayMode: PaymentMode; phonePeMode: PaymentMode; delhiveryConfigured: boolean; delhiveryTracking: { checkedAt: string | null; error: string }; emailConfigured: boolean; testMode: boolean; delhiveryBookingEnabled: boolean; paymentMode: PaymentMode };
  backupProblem: string;
}

function gatewayLabel(mode: PaymentMode, all: { paymentMode: PaymentMode; testMode: boolean }): string {
  if (mode === 'live') return 'Live keys (real money)';
  if (mode === 'test') return all.paymentMode === 'live' ? 'Test keys (hidden from customers, another gateway is live)' : 'Test keys';
  return all.paymentMode === 'simulated' && all.testMode ? 'No keys (payments simulated)' : 'No keys (off)';
}

interface AdminPageProps {
  onOpenDoc: (type: 'invoice' | 'credit_note' | 'packing_slip' | 'shipping_label' | 'quotation' | 'challan', order?: Order, quotation?: Quotation) => void;
  onRefreshStorefront: () => void;
  onSignInGoogle: () => Promise<string | null>;
  onViewStore: () => void;
  onSignOut: () => void;
}

type StaffPermission = 'products' | 'categories' | 'orders' | 'inventory' | 'quotations' | 'marketing' | 'customers' | 'support' | 'settings';

type AdminSection =
  | 'overview'
  | 'orders'
  | 'manual_orders'
  | 'products'
  | 'inventory'
  | 'quotations'
  | 'shipments'
  | 'payments'
  | 'returns'
  | 'invoices'
  | 'bulk_csv'
  | 'categories'
  | 'brands'
  | 'reviews'
  | 'customers'
  | 'tickets'
  | 'marketing'
  | 'seo'
  | 'ads'
  | 'reports'
  | 'settings'
  | 'audit_logs'
  | 'security'
  | 'whatsapp_login';

const RBAC_PERMISSION_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'products', label: 'Products & Catalog' },
  { key: 'categories', label: 'Categories & Brands' },
  { key: 'orders', label: 'Orders & Dispatch' },
  { key: 'inventory', label: 'Inventory & Stock' },
  { key: 'quotations', label: 'B2B Quotations' },
  { key: 'marketing', label: 'Coupons, Banners & CMS' },
  { key: 'customers', label: 'Customers & RBAC' },
  { key: 'support', label: 'Reviews & Tickets' },
  { key: 'settings', label: 'Settings & Audit Logs' },
];

const RBAC_ROLE_PRESETS: Record<'customer' | 'staff' | 'manager' | 'admin', string[]> = {
  customer: [],
  staff: ['orders', 'inventory', 'support'],
  manager: ['products', 'categories', 'orders', 'inventory', 'quotations', 'marketing', 'support'],
  admin: ['all'],
};

/** The permission that opens each section. The server enforces the same rules. */
const SECTION_PERMISSION: Partial<Record<AdminSection, StaffPermission>> = {
  orders: 'orders',
  manual_orders: 'orders',
  products: 'products',
  inventory: 'inventory',
  quotations: 'quotations',
  shipments: 'orders',
  payments: 'orders',
  returns: 'orders',
  invoices: 'orders',
  bulk_csv: 'products',
  categories: 'categories',
  brands: 'categories',
  reviews: 'support',
  customers: 'customers',
  tickets: 'support',
  marketing: 'marketing',
  seo: 'marketing',
  ads: 'settings',
  reports: 'orders',
  settings: 'settings',
  audit_logs: 'settings',
};

/** The courier's latest scan in one line, or '' before the first one. */
function courierNews(ord: Order): string {
  const ev = ord.trackingHistory.filter((e) => e.source === 'delhivery').at(-1);
  return ev ? [ev.status, ev.location, ev.timestamp].filter(Boolean).join(' · ') : '';
}

export function AdminPage({ onOpenDoc, onRefreshStorefront, onSignInGoogle, onViewStore, onSignOut }: AdminPageProps) {
  const [authStatus, setAuthStatus] = useState<{
    checked: boolean;
    isAdmin: boolean;
    needsFirstRunClaim: boolean;
    needsServerPasscode?: boolean;
    twoFactorRequired?: boolean;
    twoFactorEnabled?: boolean;
    permissions?: string[];
    role?: string | null;
    email: string | null;
  }>({ checked: false, isAdmin: false, needsFirstRunClaim: false, email: null });

  const [passcodeInput, setPasscodeInput] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [googleError, setGoogleError] = useState('');
  const [section, setSection] = useState<AdminSection>('overview');
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    daily: true,
    sales: true,
    catalogue: true,
    customers: true,
    marketing: false,
    admin: true,
  });
  const [data, setData] = useState<AdminDashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [focusOrderId, setFocusOrderId] = useState<number | null>(null);

  // Product Form & Edit State
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [clearDemoConfirm, setClearDemoConfirm] = useState(false);
  const [newProd, setNewProd] = useState({
    sku: '',
    modelNumber: '',
    name: '',
    categoryId: 1,
    subcategorySlug: '',
    brandId: 1,
    mrpInr: 12000,
    sellingPriceInr: 9500,
    purchasePriceInr: 7200,
    gstRate: 18,
    hsnCode: '8467',
    stockAvailable: 15,
    capacitySpec: '',
    motorPowerSpec: '',
    weightKg: 10,
    warrantyInfo: '12 Months Manufacturer Warranty against manufacturing defects.',
    shortDescription: '',
    description: '',
    videoUrl: '',
    images: [] as string[],
    variants: [] as ProductVariant[],
    isBestSeller: false,
    isFeatured: false,
    isNewArrival: true,
    isDeal: false,
    seoTitle: '',
  });
  const [newProdImgUrl, setNewProdImgUrl] = useState('');
  const [newProdVar, setNewProdVar] = useState({ label: '', skuSuffix: '', capacity: '', motorPower: '', priceInr: 9500, stock: 10 });

  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editProdImgUrl, setEditProdImgUrl] = useState('');
  const [editProdVar, setEditProdVar] = useState({ label: '', skuSuffix: '', capacity: '', motorPower: '', priceInr: 0, stock: 10 });
  const [editSpecKey, setEditSpecKey] = useState('');
  const [editSpecVal, setEditSpecVal] = useState('');

  // Bulk CSV State
  const SAMPLE_CSV_TEXT =
    'sku,model,name,categorySlug,brandSlug,subcategorySlug,mrp,sellingPrice,purchasePrice,gstRate,hsnCode,stock,capacity,motorPower,shortDescription,description,imageUrl\n' +
    'IFC-CM-250A,CM250,IND First Choice 250L Concrete Mixer,construction-machinery,ind-first-choice,concrete-mixers,38000,32500,26000,18,84743110,12,250L,2HP,Heavy duty 250L drum concrete mixer,Full detailed product description here,\n' +
    'IFC-RH-DS10,DS-10MM,IND First Choice 10mm D Shackle,rigging-hardware,ind-first-choice,d-shackles,1200,899,600,18,73269099,50,1 Ton,,Forged galvanized D shackle with screw pin,Heavy duty forged steel D shackle for lifting and rigging,';
  const [csvText, setCsvText] = useState(SAMPLE_CSV_TEXT);
  const [csvFileName, setCsvFileName] = useState('');
  const [csvImporting, setCsvImporting] = useState(false);
  const [showBulkCsv, setShowBulkCsv] = useState(false);
  const [csvResult, setCsvResult] = useState<{ created: number; updated: number; skipped: number; errors?: string[] } | null>(null);

  // Category & Brand creation / editing
  const [newCatName, setNewCatName] = useState('');
  const [newBrandName, setNewBrandName] = useState('');
  const [newBrandCountry, setNewBrandCountry] = useState('India');
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [newSubcatName, setNewSubcatName] = useState('');
  const [newSubcatImgUrl, setNewSubcatImgUrl] = useState('');
  const [editingBrand, setEditingBrand] = useState<Brand | null>(null);
  const [deletingBrandId, setDeletingBrandId] = useState<number | null>(null);
  const [reassignBrandId, setReassignBrandId] = useState<number>(0);
  const [brandError, setBrandError] = useState('');

  // Manual Order & Delivery Challan state
  type ManualOrderLine = {
    key: string;
    productId: number;
    variantId: string;
    qty: number;
    customPriceText: string;
  };
  const [moQuery, setMoQuery] = useState('');
  const [moLines, setMoLines] = useState<ManualOrderLine[]>([]);
  const [moCustomerName, setMoCustomerName] = useState('');
  const [moMobile, setMoMobile] = useState('');
  const [moEmail, setMoEmail] = useState('');
  const [moPurchaseType, setMoPurchaseType] = useState<'b2c' | 'b2b'>('b2c');
  const [moCompanyName, setMoCompanyName] = useState('');
  const [moGstin, setMoGstin] = useState('');
  const [moAddr1, setMoAddr1] = useState('');
  const [moAddr2, setMoAddr2] = useState('');
  const [moCity, setMoCity] = useState('');
  const [moState, setMoState] = useState('');
  const [moPincode, setMoPincode] = useState('');
  const [moChannel, setMoChannel] = useState('Phone');
  const [moPayment, setMoPayment] = useState<'cod' | 'paid_cash' | 'paid_upi' | 'paid_card' | 'cod_advance_paid' | 'credit_pending'>('cod');
  const [moSalesPerson, setMoSalesPerson] = useState('');
  const [moCoupon, setMoCoupon] = useState('');
  const [moNote, setMoNote] = useState('');
  const [moMakeChallan, setMoMakeChallan] = useState(true);
  const [moTransport, setMoTransport] = useState('Not decided yet');
  const [moVehicleNo, setMoVehicleNo] = useState('');
  const [moTransporter, setMoTransporter] = useState('');
  const [moLrNo, setMoLrNo] = useState('');
  const [moEwayBill, setMoEwayBill] = useState('');
  const [moChallanNote, setMoChallanNote] = useState('');
  const [moConfirmed, setMoConfirmed] = useState(false);
  const [moCalcBusy, setMoCalcBusy] = useState(false);
  const [moSubmitBusy, setMoSubmitBusy] = useState(false);
  const [moError, setMoError] = useState('');
  const [moTotals, setMoTotals] = useState<{
    subtotalInr: number;
    gstTotalInr: number;
    discountInr: number;
    appliedCoupon: string;
    shippingInr: number;
    totalInr: number;
    carrier: string;
  } | null>(null);
  const [moCreated, setMoCreated] = useState<{ order: Order; challanNumber: string } | null>(null);

  // Inventory adjustment
  const [adjProdId, setAdjProdId] = useState<number>(1);
  const [adjVariantId, setAdjVariantId] = useState('');
  const [adjDelta, setAdjDelta] = useState<number>(5);
  const [adjField, setAdjField] = useState<'available' | 'incoming' | 'damaged'>('available');
  const [adjWarehouse, setAdjWarehouse] = useState('Kanpur, UP');
  const [adjReason, setAdjReason] = useState('Physical cycle count');

  // Order filter
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');

  // Quotation editor
  const [editingQuote, setEditingQuote] = useState<Quotation | null>(null);
  const [quoteUnitPrice, setQuoteUnitPrice] = useState(25000);

  // Coupon form
  const [couponCode, setCouponCode] = useState('');
  const [couponExpiry, setCouponExpiry] = useState('');
  const [couponDiscount, setCouponDiscount] = useState(10);
  const [couponType, setCouponType] = useState<'percent' | 'flat'>('percent');

  // Settings form
  const [settingsDraft, setSettingsDraft] = useState<SiteSettings | null>(null);

  // SEO & Indexing state
  const [seoAutofillBusy, setSeoAutofillBusy] = useState(false);
  const [seoAutofillResult, setSeoAutofillResult] = useState<{ updatedProducts: number; updatedCms: number } | null>(null);

  // Customers & RBAC user management state
  const [showAddUser, setShowAddUser] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [userFormError, setUserFormError] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState<'all' | 'customer' | 'staff' | 'manager' | 'admin'>('all');
  const [newUserForm, setNewUserForm] = useState<{
    fullName: string;
    email: string;
    phone: string;
    companyName: string;
    gstin: string;
    role: 'customer' | 'staff' | 'manager' | 'admin';
    permissions: string[];
  }>({
    fullName: '',
    email: '',
    phone: '',
    companyName: '',
    gstin: '',
    role: 'staff',
    permissions: [...RBAC_ROLE_PRESETS.staff],
  });
  const [editingRbacUserId, setEditingRbacUserId] = useState<number | null>(null);
  const [editingRbacRole, setEditingRbacRole] = useState<'customer' | 'staff' | 'manager' | 'admin'>('customer');
  const [editingRbacPerms, setEditingRbacPerms] = useState<string[]>([]);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<number | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<number | null>(null);

  // Dispatch, refund and quotation conversion dialogs
  const [dispatchOrder, setDispatchOrder] = useState<Order | null>(null);
  const [dispatchCourier, setDispatchCourier] = useState('');
  const [dispatchAwb, setDispatchAwb] = useState('');
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [reopenTarget, setReopenTarget] = useState<Order | null>(null);
  const [refundOrder, setRefundOrder] = useState<Order | null>(null);
  const [refundReference, setRefundReference] = useState('');
  const [convertQuote, setConvertQuote] = useState<Quotation | null>(null);
  const [convertAddr, setConvertAddr] = useState({ line1: '', city: '', state: '', pincode: '' });
  const [actionBusy, setActionBusy] = useState(false);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const checkAdminAccess = async () => {
    try {
      let headers: Record<string, string> = {};
      try {
        const res = await authFetch('/api/admin/auth-status');
        if (res.ok) {
          const d = await res.json();
          setAuthStatus({ checked: true, ...d });
          if (d.isAdmin) loadDashboard();
          return;
        }
      } catch {
        // user not signed in yet, fetch unauthenticated status
      }
      const res = await fetch('/api/admin/auth-status', { headers });
      const d = await res.json();
      setAuthStatus({ checked: true, ...d });
    } catch {
      setAuthStatus({ checked: true, isAdmin: false, needsFirstRunClaim: false, email: null });
    }
  };

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/admin/dashboard');
      if (res.status === 401) await checkAdminAccess(); // the session has ended, so ask to sign in again
      if (res.ok) {
        const d = (await res.json()) as AdminDashboardData;
        setData(d);
        setSettingsDraft(d.settings);
        if (d.products[0]) setAdjProdId(d.products[0].id);
        if (d.categories[0]) setNewProd((p) => ({ ...p, categoryId: d.categories[0].id }));
        if (d.brands[0]) setNewProd((p) => ({ ...p, brandId: d.brands[0].id }));
      }
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    checkAdminAccess();
  }, []);

  const handlePasscodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const endpoint = authStatus.needsFirstRunClaim ? '/api/admin/claim' : '/api/admin/login';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const d = await res.json();
      if (!res.ok) {
        setAuthError(d.error || 'Authentication failed.');
        return;
      }
      setInMemoryAdminToken(d.token);
      setTwoFactorProof(null);
      setPasscodeInput('');
      if (d.twoFactorRequired) {
        setAuthStatus({ ...authStatus, twoFactorRequired: true });
        return;
      }
      setAuthStatus({
        checked: true,
        isAdmin: true,
        needsFirstRunClaim: false,
        email: 'admin@indfirstchoice.in',
        role: 'admin',
        permissions: ['all'],
        twoFactorEnabled: false,
      });
      loadDashboard();
    } catch {
      setAuthError('Network error during admin authentication.');
    }
  };

  const handleCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    try {
      const res = await authFetch('/api/admin/2fa/verify', { method: 'POST', body: JSON.stringify({ code: codeInput }) });
      const d = await res.json();
      if (!res.ok) {
        setAuthError(d.error || 'Unable to check the code.');
        return;
      }
      setTwoFactorProof(d.proof);
      setCodeInput('');
      await checkAdminAccess();
      if (d.usedRecovery) notify(`Recovery code used. ${d.recoveryLeft} left.`);
    } catch {
      setAuthError('Network error. Please try again.');
    }
  };

  if (!authStatus.checked) {
    return <div className="p-12 text-center text-sm text-neutral-600">Checking admin authorization...</div>;
  }

  if (!authStatus.isAdmin && authStatus.twoFactorRequired) {
    return (
      <div className="bg-[#F5F6F8] min-h-screen py-14">
        <div className="mx-auto max-w-md px-4">
          <form onSubmit={handleCodeSubmit} className="rounded-2xl border border-neutral-200 bg-white p-8 space-y-4 text-[13px] shadow-sm">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#101419] text-[#FFC107]">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <h1 className="text-lg font-extrabold text-[#101419]">Enter your code</h1>
            </div>
            <p className="text-neutral-600">Open the authenticator app on your phone and type the 6-digit code for IND First Choice.</p>
            <input
              autoFocus
              required
              autoComplete="one-time-code"
              aria-label="6-digit code or recovery code"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="6-digit code"
              className="w-full rounded-lg border border-neutral-300 px-3 py-2.5 font-mono text-base"
            />
            {authError && <p role="alert" className="font-semibold text-red-600">{authError}</p>}
            <button type="submit" className="w-full rounded-lg bg-[#FFC107] py-3 font-extrabold text-[#101419] hover:bg-[#E5AC00] cursor-pointer">
              Open Admin Console
            </button>
            <p className="text-neutral-600">Lost your phone? Type one of your recovery codes instead.</p>
            <button type="button" onClick={onSignOut} className="font-semibold underline underline-offset-2 cursor-pointer">Cancel</button>
          </form>
        </div>
      </div>
    );
  }

  if (!authStatus.isAdmin) {
    return (
      <div className="bg-[#F5F6F8] min-h-screen py-14">
        <div className="mx-auto max-w-md px-4">
          <div className="rounded-2xl border border-neutral-200 bg-white p-8 space-y-5 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#101419] text-[#FFC107]">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-extrabold text-[#101419]">
                  {authStatus.needsFirstRunClaim ? 'Claim IND First Choice Admin Access' : 'IND First Choice Admin Console'}
                </h1>
                <p className="text-xs text-neutral-500">Server-verified Role-Based Access Control</p>
              </div>
            </div>

            {authStatus.needsFirstRunClaim && (
              <p className="rounded-lg bg-[#F5F6F8] p-3 text-xs text-neutral-700 leading-relaxed">
                No server admin passcode is configured yet. Create your first-run admin passcode below (stored hashed with scrypt in PostgreSQL) or sign in with your owner Google account.
              </p>
            )}

            {authStatus.needsServerPasscode && (
              <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
                No admin passcode is set on this server. Add ADMIN_PASSCODE to the server environment and restart it.
              </p>
            )}

            <form onSubmit={handlePasscodeSubmit} className="space-y-3 text-xs">
              <label className="font-bold text-neutral-700 block">
                {authStatus.needsFirstRunClaim ? 'Set Admin Passcode (min 6 chars)' : 'Enter Admin Passcode'}
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Enter admin passcode..."
                className="w-full rounded-lg border border-neutral-300 px-3 py-2.5 text-sm"
              />
              {authError && <p className="font-semibold text-red-600">{authError}</p>}
              <button
                type="submit"
                className="w-full rounded-lg bg-[#FFC107] py-3 text-xs font-extrabold text-[#101419] hover:bg-[#E5AC00] cursor-pointer"
              >
                {authStatus.needsFirstRunClaim ? 'Claim & Open Admin Console' : 'Unlock Admin Console'}
              </button>
            </form>

            <div className="border-t border-neutral-200 pt-4 text-center space-y-2">
              <p className="text-[11px] text-neutral-500">Or sign in with an authorized Admin Google account:</p>
              <button
                type="button"
                onClick={async () => {
                  setGoogleError('');
                  const error = await onSignInGoogle();
                  if (error) setGoogleError(error);
                  else setTimeout(checkAdminAccess, 400);
                }}
                className="w-full rounded-lg bg-[#101419] py-2.5 text-xs font-bold text-white cursor-pointer"
              >
                Sign In with Google
              </button>
              {googleError && <p role="alert" className="text-xs font-semibold text-red-600 break-words">{googleError}</p>}
              <button type="button" onClick={onViewStore} className="pt-1 text-xs font-semibold underline underline-offset-2 cursor-pointer">
                Back to store
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/products', { method: 'POST', body: JSON.stringify(newProd) });
    if (res.ok) {
      setShowAddProduct(false);
      setNewProd({
        sku: '',
        modelNumber: '',
        name: '',
        categoryId: data?.categories[0]?.id || 1,
        subcategorySlug: '',
        brandId: data?.brands[0]?.id || 1,
        mrpInr: 12000,
        sellingPriceInr: 9500,
        purchasePriceInr: 7200,
        gstRate: 18,
        hsnCode: '8467',
        stockAvailable: 15,
        capacitySpec: '',
        motorPowerSpec: '',
        weightKg: 10,
        warrantyInfo: '12 Months Manufacturer Warranty against manufacturing defects.',
        shortDescription: '',
        description: '',
        videoUrl: '',
        images: [],
        variants: [],
        isBestSeller: false,
        isFeatured: false,
        isNewArrival: true,
        isDeal: false,
        seoTitle: '',
      });
      notify('Product added to catalog.');
      await loadDashboard();
      onRefreshStorefront();
    } else {
      const err = await res.json();
      notify(err.error || 'Failed to add product.');
    }
  };

  const handleSaveEditedProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    const res = await authFetch(`/api/admin/products/${editingProduct.id}`, {
      method: 'PUT',
      body: JSON.stringify(editingProduct),
    });
    if (res.ok) {
      setEditingProduct(null);
      notify('Product updated.');
      await loadDashboard();
      onRefreshStorefront();
    } else {
      const err = await res.json();
      notify(err.error || 'Failed to update product.');
    }
  };

  const handleClearDemoProducts = async (mode: 'demo' | 'all') => {
    const res = await authFetch('/api/admin/products/clear-demo', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    });
    const d = await res.json();
    if (res.ok) {
      setClearDemoConfirm(false);
      setEditingProduct(null);
      notify(`Cleared ${d.deletedCount} ${mode === 'all' ? 'catalog' : 'demo'} products.`);
      await loadDashboard();
      onRefreshStorefront();
    } else {
      notify(d.error || 'Unable to clear products.');
    }
  };

  const handleCsvFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      notify('CSV file must be smaller than 3 MB.');
      e.target.value = '';
      return;
    }
    try {
      const content = (await file.text()).replace(/^\uFEFF/, '');
      setCsvText(content);
      setCsvFileName(file.name);
      setCsvResult(null);
      notify(`Loaded "${file.name}". Review rows and click Import / Update CSV Rows.`);
    } catch {
      notify('Unable to read CSV file.');
    }
    e.target.value = '';
  };

  const handleDownloadSampleCsv = () => {
    const blob = new Blob([`\uFEFF${SAMPLE_CSV_TEXT}\n`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ind-first-choice-product-listing-sample.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBulkCsvImport = async () => {
    if (!csvText.trim()) {
      notify('Please upload a CSV file or paste CSV rows first.');
      return;
    }
    setCsvImporting(true);
    setCsvResult(null);
    try {
      const res = await authFetch('/api/admin/products/bulk-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText }),
      });
      const d = await res.json();
      if (res.ok) {
        setCsvResult({
          created: Number(d.created ?? d.imported ?? 0),
          updated: Number(d.updated ?? 0),
          skipped: Number(d.skipped ?? 0),
          errors: Array.isArray(d.errors) ? d.errors : [],
        });
        notify(`CSV done: ${d.created ?? 0} created, ${d.updated ?? 0} updated${d.skipped ? `, ${d.skipped} skipped` : ''}.`);
        await loadDashboard();
        onRefreshStorefront();
      } else {
        notify(d.error || 'CSV import failed.');
      }
    } catch {
      notify('CSV import failed. Please try again.');
    } finally {
      setCsvImporting(false);
    }
  };

  const handleDuplicateProduct = async (id: number) => {
    const res = await authFetch(`/api/admin/products/${id}/duplicate`, { method: 'POST' });
    if (res.ok) {
      notify('Product duplicated.');
      await loadDashboard();
      onRefreshStorefront();
    }
  };

  const handleDeleteProduct = async (id: number, hard = false) => {
    const res = await authFetch(`/api/admin/products/${id}${hard ? '?hard=true' : ''}`, { method: 'DELETE' });
    if (res.ok) {
      notify(hard ? 'Product deleted permanently.' : 'Product archived.');
      await loadDashboard();
      onRefreshStorefront();
    }
  };

  /** Runs an admin action, then shows its result and reloads. Returns true when it worked. */
  const runAction = async (path: string, method: string, body: unknown, success: string): Promise<boolean> => {
    try {
      const res = await authFetch(path, { method, body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) {
        notify(d.error || 'Action failed. Please try again.');
        return false;
      }
      notify(success);
      await loadDashboard();
      return true;
    } catch {
      notify('Network error. Please try again.');
      return false;
    }
  };

  const handleOrderUpdate = (id: number, patch: Record<string, string>) =>
    runAction(`/api/admin/orders/${id}`, 'PUT', patch, 'Order updated.');

  const handleCancelOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget || actionBusy) return;
    setActionBusy(true);
    const ok = await runAction(
      `/api/admin/orders/${cancelTarget.id}`,
      'PUT',
      { orderStatus: 'cancelled', trackingNote: cancelReason.trim() },
      `Order ${cancelTarget.orderNumber} cancelled.`,
    );
    setActionBusy(false);
    if (ok) {
      setCancelTarget(null);
      onRefreshStorefront();
    }
  };

  const handleReopenOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reopenTarget || actionBusy) return;
    setActionBusy(true);
    const ok = await runAction(
      `/api/admin/orders/${reopenTarget.id}/reopen`,
      'POST',
      {},
      `Order ${reopenTarget.orderNumber} is confirmed again.`,
    );
    setActionBusy(false);
    if (ok) {
      setReopenTarget(null);
      onRefreshStorefront();
    }
  };

  const handleReturnedGoods = async (id: number, returnedGoods: 'good' | 'damaged') => {
    const ok = await runAction(
      `/api/admin/orders/${id}`,
      'PUT',
      { orderStatus: 'returned', returnedGoods },
      returnedGoods === 'good' ? 'Goods added back to stock.' : 'Goods recorded as damaged.',
    );
    if (ok) onRefreshStorefront();
  };

  /** Opens the credit note, or issues it when an invoiced order was undone without one. */
  const creditNoteButton = (ord: Order) => {
    if (ord.creditNoteNumber) {
      return (
        <button type="button" onClick={() => onOpenDoc('credit_note', ord)} className="rounded-lg border border-neutral-300 px-3 py-1.5 font-bold cursor-pointer">
          Credit Note {ord.creditNoteNumber}
        </button>
      );
    }
    if (!ord.invoiceNumber || !['cancelled', 'returned'].includes(ord.orderStatus)) return null;
    return (
      <button
        type="button"
        onClick={() => runAction(`/api/admin/orders/${ord.id}/credit-note`, 'POST', {}, 'GST credit note issued.')}
        className="rounded-lg border border-red-600 px-3 py-1.5 font-bold text-red-700 cursor-pointer"
      >
        Issue Credit Note
      </button>
    );
  };

  const openDispatch = (ord: Order) => {
    setDispatchOrder(ord);
    setDispatchCourier(ord.courierPartner);
    setDispatchAwb('');
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchOrder || actionBusy) return;
    setActionBusy(true);
    const ok = await runAction(
      `/api/admin/orders/${dispatchOrder.id}/dispatch`,
      'POST',
      { courierPartner: dispatchCourier, awbNumber: dispatchAwb },
      'Order dispatched.',
    );
    setActionBusy(false);
    if (ok) setDispatchOrder(null);
  };

  // Name of the gateway that can send this refund back, or '' when it has to be paid by hand
  const gatewayRefund =
    !refundOrder?.razorpayPaymentId ||
    refundOrder.razorpayPaymentId.startsWith('pay_test_') ||
    // Paid in two parts: the gateway can only send back the first one by itself
    (isAdvanceOrder(refundOrder) && (refundOrder.refundAmountInr || 0) > refundOrder.totalInr - (refundOrder.codBalanceInr || 0))
      ? ''
      : refundOrder.paymentGateway === 'phonepe'
        ? data?.integrations.phonePeConfigured ? 'PhonePe' : ''
        : data?.integrations.razorpayConfigured ? 'Razorpay' : '';

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundOrder || actionBusy) return;
    setActionBusy(true);
    const ok = await runAction(
      `/api/admin/orders/${refundOrder.id}/refund`,
      'POST',
      { reference: refundReference },
      gatewayRefund === 'PhonePe' && !refundReference ? 'Refund sent to PhonePe. The status updates on its own.' : 'Refund recorded.',
    );
    setActionBusy(false);
    if (ok) setRefundOrder(null);
  };

  const handleConvertQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertQuote || actionBusy) return;
    setActionBusy(true);
    const ok = await runAction(
      `/api/admin/quotations/${convertQuote.id}/convert`,
      'POST',
      convertAddr,
      'Quotation converted to an order.',
    );
    setActionBusy(false);
    if (ok) setConvertQuote(null);
  };

  const handleDownloadAttachment = async (q: Quotation) => {
    const res = await authFetch(`/api/admin/quotations/${q.id}/attachment`);
    if (!res.ok) {
      notify('Unable to download the file.');
      return;
    }
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = q.poAttachmentName;
    a.click();
    URL.revokeObjectURL(url);
  };

  /** Opens WhatsApp with a ready message, for the admin to check and send. */
  const whatsappLink = (ord: Order) => {
    const digits = ord.customerPhone.replace(/\D/g, '').slice(-10);
    const shipped = ord.awbNumber ? ` It was sent by ${ord.courierPartner}, tracking number ${ord.awbNumber}.` : '';
    const text = `Hello ${ord.customerName}, your IND First Choice order ${ord.orderNumber} is now ${ord.orderStatus.replace(/_/g, ' ')}.${shipped}`;
    return `https://wa.me/91${digits}?text=${encodeURIComponent(text)}`;
  };

  const adjVariants = data?.products.find((p) => p.id === adjProdId)?.variants || [];

  const handleStockAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/admin/inventory/adjust', {
      method: 'POST',
      body: JSON.stringify({
        productId: adjProdId,
        variantId: adjVariantId,
        delta: adjDelta,
        field: adjField,
        warehouse: adjWarehouse,
        reason: adjReason,
      }),
    });
    if (res.ok) {
      notify('Stock level adjusted.');
      await loadDashboard();
      onRefreshStorefront();
    } else {
      const d = await res.json().catch(() => ({}));
      notify(d.error || 'Unable to adjust stock.');
    }
  };

  const handleExportReport = async (type: 'sales' | 'inventory' | 'products') => {
    const res = await authFetch(`/api/admin/reports/export?type=${type}`);
    if (res.ok) {
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        type === 'products'
          ? 'ind-first-choice-products-catalog.csv'
          : `ind-first-choice-${type}-report.csv`;
      a.click();
      URL.revokeObjectURL(url);
      notify(type === 'products' ? 'Exported products catalog CSV.' : `Exported ${type} report CSV.`);
    } else {
      notify('Unable to export CSV right now.');
    }
  };

  type NavItem = { id: AdminSection; label: string; icon: typeof LayoutDashboard };
  const navGroups: Array<{ key: string; title: string; items: NavItem[] }> = [
    {
      key: 'daily',
      title: 'DAILY WORK',
      items: [
        { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'orders', label: 'Orders', icon: ShoppingCart },
        { id: 'manual_orders', label: 'Manual Orders', icon: ClipboardPlus },
        { id: 'products', label: 'Products', icon: Package },
        { id: 'inventory', label: 'Inventory', icon: Boxes },
        { id: 'quotations', label: 'Wholesale Enquiries', icon: Handshake },
      ],
    },
    {
      key: 'sales',
      title: 'SALES & SHIPPING',
      items: [
        { id: 'shipments', label: 'Shipments', icon: Truck },
        { id: 'payments', label: 'Payments', icon: CreditCard },
        { id: 'returns', label: 'Returns & Refunds', icon: RotateCcw },
        { id: 'invoices', label: 'Invoices & Credit Notes', icon: FileText },
      ],
    },
    {
      key: 'catalogue',
      title: 'CATALOGUE',
      items: [
        { id: 'bulk_csv', label: 'Bulk Import / Export', icon: FileSpreadsheet },
        { id: 'categories', label: 'Categories', icon: FolderTree },
        { id: 'brands', label: 'Brands', icon: Tag },
        { id: 'reviews', label: 'Reviews', icon: Star },
      ],
    },
    {
      key: 'customers',
      title: 'CUSTOMERS',
      items: [
        { id: 'customers', label: 'Customers', icon: Users },
        { id: 'tickets', label: 'Support Tickets', icon: Headphones },
      ],
    },
    {
      key: 'marketing',
      title: 'MARKETING & CONTENT',
      items: [
        { id: 'marketing', label: 'Coupons, Banners & CMS', icon: TicketPercent },
        { id: 'seo', label: 'SEO & Indexing', icon: Globe },
        { id: 'ads', label: 'Ads & Tracking', icon: Megaphone },
      ],
    },
    {
      key: 'admin',
      title: 'ADMIN',
      items: [
        { id: 'reports', label: 'Reports', icon: BarChart3 },
        { id: 'settings', label: 'Website Settings', icon: Settings },
        { id: 'security', label: 'Backup & 2-Step Login', icon: Lock },
        { id: 'whatsapp_login', label: 'WhatsApp Login', icon: MessageCircle },
        { id: 'audit_logs', label: 'Security & Audit Logs', icon: ShieldCheck },
      ],
    },
  ];

  const canSee = (id: AdminSection) => {
    if (id === 'whatsapp_login') return authStatus.role === 'admin';
    const needed = SECTION_PERMISSION[id];
    const granted = authStatus.permissions || [];
    return !needed || authStatus.role === 'admin' || granted.includes('all') || granted.includes(needed);
  };
  const visibleNavGroups = navGroups
    .map((g) => ({ ...g, items: g.items.filter((i) => canSee(i.id)) }))
    .filter((g) => g.items.length > 0);

  const selectSection = (id: AdminSection, groupKey?: string) => {
    setSection(id);
    setFocusOrderId(null);
    setMenuOpen(false);
    window.scrollTo({ top: 0 });
    if (groupKey) {
      setOpenGroups((prev) => ({ ...prev, [groupKey]: true }));
    }
  };

  // A new order that is still unpaid is not work yet: it is cancelled by itself if the payment never comes
  const newOrders = (data?.orders || []).filter(
    (o) =>
      o.orderStatus === 'confirmed' ||
      (o.orderStatus === 'new' && !['pending', 'failed', 'cod_advance_pending'].includes(o.paymentStatus)),
  );
  const toDispatch = (data?.orders || [])
    .filter((o) => ['confirmed', 'packing', 'ready_to_dispatch'].includes(o.orderStatus) && o.paymentStatus !== 'balance_pending')
    .reverse();
  const balanceDue = (data?.orders || []).filter(canPayBalance);
  const onTheWay = (data?.orders || []).filter((o) => ['shipped', 'in_transit'].includes(o.orderStatus));
  const returnsOpen = (data?.orders || []).filter((o) => o.orderStatus === 'return_requested').length;
  const openEnquiries = (data?.quotations || []).filter((q) => q.status === 'requested').length;
  const openTickets = (data?.tickets || []).filter((t) => t.status === 'open').length;
  const lowStock = (data?.products || [])
    .filter((p) => p.isActive && p.stockAvailable <= p.lowStockThreshold)
    .sort((x, y) => x.stockAvailable - y.stockAvailable);
  const alerts = (
    [
      ['Orders to process', newOrders.length, 'orders'],
      ['Return requests', returnsOpen, 'returns'],
      ['Wholesale enquiries', openEnquiries, 'quotations'],
      ['Support tickets', openTickets, 'tickets'],
      ['Low stock products', lowStock.length, 'inventory'],
    ] as Array<[string, number, AdminSection]>
  ).filter(([, count, target]) => count > 0 && canSee(target));
  const alertCount = alerts.reduce((sum, [, count]) => sum + count, 0);

  const needle = searchText.trim().toLowerCase();
  const needleDigits = /^[\d\s+()-]+$/.test(needle) ? needle.replace(/\D/g, '') : '';
  const searchActive = needle.length >= 2;
  const orderHits = searchActive
    ? (data?.orders || [])
        .filter(
          (o) =>
            [o.orderNumber, o.customerName, o.companyName, o.awbNumber].some((v) => (v || '').toLowerCase().includes(needle)) ||
            (needleDigits.length >= 4 && o.customerPhone.replace(/\D/g, '').includes(needleDigits)),
        )
        .slice(0, 6)
    : [];
  const productHits =
    searchActive && canSee('products')
      ? (data?.products || [])
          .filter((p) => [p.name, p.sku, p.modelNumber].some((v) => v.toLowerCase().includes(needle)))
          .slice(0, 6)
      : [];

  const openOrder = (ord: Order) => {
    selectSection('orders', 'daily');
    setOrderStatusFilter('all');
    setFocusOrderId(ord.id);
    setSearchText('');
  };

  const openProduct = (p: Product) => {
    selectSection('products', 'daily');
    setEditingProduct(p);
    setShowAddProduct(false);
    setShowBulkCsv(false);
    setEditProdImgUrl('');
    setEditProdVar({ label: '', skuSuffix: '', capacity: '', motorPower: '', priceInr: p.sellingPriceInr, stock: 10 });
    setSearchText('');
  };

  const filteredOrders =
    data?.orders.filter((o) =>
      focusOrderId !== null ? o.id === focusOrderId : orderStatusFilter === 'all' || o.orderStatus === orderStatusFilter,
    ) || [];

  return (
    <div className="min-h-screen bg-[#F4F3EF] lg:pl-[268px] print:pl-0">
      {/* Full-height dark sidebar */}
      <aside
        className={`no-print fixed inset-y-0 left-0 z-40 flex w-[268px] flex-col bg-[#101419] text-neutral-200 transition-transform lg:translate-x-0 ${
          menuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-[62px] shrink-0 items-center gap-3 border-b border-white/10 px-4">
          <span className="rounded-md bg-white px-1.5 py-1">
            <img src="/assets/logos/ind-first-choice-logo-header.jpg" alt="IND First Choice" className="h-8 w-auto" />
          </span>
          <span className="text-lg font-extrabold text-white">Admin</span>
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-3 [scrollbar-color:#4b5563_transparent] [scrollbar-width:thin]">
          {visibleNavGroups.map((group, gi) => {
            const isOpen = openGroups[group.key] ?? true;
            return (
              <div key={group.key} className={gi === 1 ? 'mt-3 border-t border-white/10 pt-4' : gi > 1 ? 'pt-4' : ''}>
                <button
                  type="button"
                  onClick={() => setOpenGroups((prev) => ({ ...prev, [group.key]: !isOpen }))}
                  className="flex w-full items-center justify-between px-2.5 pb-1.5 text-[11.5px] font-bold tracking-[0.07em] text-neutral-400 hover:text-white cursor-pointer"
                >
                  <span>{group.title}</span>
                  {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                </button>
                {isOpen &&
                  group.items.map((item) => {
                    const Icon = item.icon;
                    const active = section === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => selectSection(item.id, group.key)}
                        className={`flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-[14.5px] transition cursor-pointer ${
                          active ? 'bg-[#FFC107] font-bold text-[#101419]' : 'font-medium text-neutral-200 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <Icon className="h-[17px] w-[17px] shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
              </div>
            );
          })}
        </nav>
        <div className="flex shrink-0 items-center justify-between border-t border-white/10 px-5 py-3.5 text-sm font-semibold sm:hidden">
          <button type="button" onClick={onViewStore} className="underline underline-offset-2 cursor-pointer">View store</button>
          <button type="button" onClick={onSignOut} className="text-red-400 cursor-pointer">Sign out</button>
        </div>
      </aside>
      {menuOpen && <button type="button" aria-label="Close menu" onClick={() => setMenuOpen(false)} className="fixed inset-0 z-30 bg-black/50 lg:hidden" />}

      {/* Slim top bar */}
      {(searchActive || bellOpen) && (
        <button
          type="button"
          aria-label="Close"
          onClick={() => {
            setSearchText('');
            setBellOpen(false);
          }}
          className="fixed inset-0 z-10 cursor-default"
        />
      )}
      <header className="no-print sticky top-0 z-20 flex h-[62px] items-center gap-3 border-b border-neutral-200 bg-white px-4 sm:gap-4 lg:px-7">
        <button type="button" aria-label="Open menu" onClick={() => setMenuOpen(true)} className="lg:hidden cursor-pointer">
          <Menu className="h-5 w-5" />
        </button>
        <div className="relative w-full max-w-[430px]">
          <label className="flex h-10 items-center gap-2.5 rounded-md border border-neutral-200 px-3.5 focus-within:border-[#101419]">
            <Search className="h-4 w-4 shrink-0 text-neutral-500" />
            <input
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                setBellOpen(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setSearchText('');
                if (e.key === 'Enter') {
                  if (orderHits[0]) openOrder(orderHits[0]);
                  else if (productHits[0]) openProduct(productHits[0]);
                }
              }}
              aria-label="Search order, mobile or product"
              placeholder="Search order, mobile, product..."
              className="w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-neutral-500"
            />
          </label>
          {searchActive && (
            <div className="absolute left-0 right-0 top-12 max-h-[70vh] overflow-y-auto rounded-xl border border-neutral-200 bg-white p-2 text-sm shadow-xl">
              {orderHits.length > 0 && <div className="px-2.5 py-1.5 text-xs font-bold text-neutral-500">Orders</div>}
              {orderHits.map((o) => (
                <button key={o.id} type="button" onClick={() => openOrder(o)} className="block w-full rounded-lg px-2.5 py-2 text-left hover:bg-neutral-100 cursor-pointer">
                  <div className="font-bold">{o.orderNumber}</div>
                  <div className="text-[13px] text-neutral-600">{o.customerName} · {o.customerPhone} · {formatINR(o.totalInr)}</div>
                </button>
              ))}
              {productHits.length > 0 && <div className="px-2.5 py-1.5 text-xs font-bold text-neutral-500">Products</div>}
              {productHits.map((p) => (
                <button key={p.id} type="button" onClick={() => openProduct(p)} className="block w-full rounded-lg px-2.5 py-2 text-left hover:bg-neutral-100 cursor-pointer">
                  <div className="font-bold">{p.name}</div>
                  <div className="text-[13px] text-neutral-600">{p.sku} · {priceLabel(p.sellingPriceInr)} · Stock {p.stockAvailable}</div>
                </button>
              ))}
              {orderHits.length === 0 && productHits.length === 0 && <div className="px-2.5 py-3 text-neutral-600">No order or product found.</div>}
            </div>
          )}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-4 text-sm">
          <div className="relative">
            <button
              type="button"
              aria-label={`Pending work: ${alertCount}`}
              aria-expanded={bellOpen}
              onClick={() => {
                setBellOpen(!bellOpen);
                setSearchText('');
              }}
              className="relative rounded-lg border border-neutral-200 p-2 cursor-pointer"
            >
              <Bell className="h-4 w-4" />
              {alertCount > 0 && (
                <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#C01818] px-1 text-[11px] font-bold text-white">{alertCount}</span>
              )}
            </button>
            {bellOpen && (
              <div className="absolute right-0 top-12 w-72 rounded-xl border border-neutral-200 bg-white p-2 shadow-xl">
                {alerts.length === 0 && <div className="px-2.5 py-3 text-neutral-600">No pending work.</div>}
                {alerts.map(([label, count, target]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setBellOpen(false);
                      selectSection(target);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2.5 font-semibold hover:bg-neutral-100 cursor-pointer"
                  >
                    {label}
                    <span className="flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-[#C01818] px-1.5 text-xs font-bold text-white">{count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" onClick={onViewStore} className="hidden font-semibold underline underline-offset-2 sm:inline cursor-pointer">View store</button>
          <span className="hidden text-neutral-600 xl:inline">{authStatus.email}</span>
          <button type="button" onClick={onSignOut} className="hidden font-semibold text-[#C01818] sm:inline cursor-pointer">Sign out</button>
        </div>
      </header>
      {toast && (
        <div role="status" className="fixed right-5 top-[74px] z-50 rounded-lg bg-[#FFC107] px-4 py-2.5 text-xs font-extrabold text-[#101419] shadow-lg">{toast}</div>
      )}

      <div className="px-4 py-7 lg:px-7">
        <main className="min-w-0 w-full space-y-6">
          {data?.integrations.testMode && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-900">
              TEST MODE:{' '}
              {data.integrations.paymentMode === 'live'
                ? 'live payment keys are set, so payments take REAL money.'
                : data.integrations.paymentMode === 'test'
                  ? "payments use the gateway's test keys, so no real money is taken."
                  : 'payments are simulated.'}{' '}
              Turn off APP_TEST_MODE before going live.
            </div>
          )}
          {data && authStatus.twoFactorEnabled === false && section !== 'security' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-900">
              2-step login is off. Turn it on so that nobody can open the admin panel with your password alone.
              <button type="button" onClick={() => selectSection('security', 'admin')} className="rounded-lg bg-[#101419] px-4 py-2 text-white cursor-pointer">Set up</button>
            </div>
          )}
          {data?.backupProblem && section !== 'security' && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-700">
              {data.backupProblem}
              <button type="button" onClick={() => selectSection('security', 'admin')} className="rounded-lg bg-[#101419] px-4 py-2 text-white cursor-pointer">Open backups</button>
            </div>
          )}
          {loading && !data && <div className="rounded-xl bg-white p-8 text-xs text-neutral-600">Loading admin metrics...</div>}

          {data && section === 'overview' && (
            <div className="space-y-6">
              <div>
                <h1 className="text-[27px] font-extrabold tracking-tight text-[#101419]">Namaste, Admin</h1>
                <p className="mt-0.5 text-[15px] text-neutral-600">
                  {new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' })}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-7">
                {([
                  ['Orders', ShoppingCart, 'orders', newOrders.length],
                  ['Dispatch', Truck, 'shipments', toDispatch.length],
                  ['New order', ClipboardPlus, 'manual_orders', 0],
                  ['Payments', CreditCard, 'payments', 0],
                  ['Returns', RotateCcw, 'returns', returnsOpen],
                  ['Products', Package, 'products', 0],
                  ['Add product', PackagePlus, 'products', 0],
                  ['CSV import', FileSpreadsheet, 'bulk_csv', 0],
                  ['Stock', Boxes, 'inventory', lowStock.length],
                  ['Enquiries', Handshake, 'quotations', openEnquiries],
                  ['Customers', Users, 'customers', 0],
                  ['Coupons', TicketPercent, 'marketing', 0],
                  ['Reports', BarChart3, 'reports', 0],
                  ['Settings', Settings, 'settings', 0],
                ] as Array<[string, typeof Package, AdminSection, number]>)
                  .filter((t) => canSee(t[2]))
                  .map(([label, Icon, target, count]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => {
                        if (label === 'Add product') {
                          setEditingProduct(null);
                          setShowBulkCsv(false);
                          setShowAddProduct(true);
                        }
                        selectSection(target);
                      }}
                      className="relative flex h-[78px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-neutral-200 bg-white text-[15px] font-semibold text-[#101419] transition hover:border-[#FFC107] cursor-pointer"
                    >
                      <Icon className="h-5 w-5 text-neutral-600" />
                      {label}
                      {count > 0 && (
                        <span className="absolute right-2 top-1.5 flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-[#C01818] px-1.5 text-xs font-bold text-white">{count}</span>
                      )}
                    </button>
                  ))}
              </div>

              <section className="rounded-2xl border border-neutral-200 bg-white">
                <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-3.5">
                  <h2 className="text-lg font-extrabold text-[#101419]">Dispatch and stock</h2>
                  {canSee('shipments') && (
                    <button type="button" onClick={() => selectSection('shipments')} className="text-sm font-semibold underline underline-offset-2 cursor-pointer">Shipments</button>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-7 p-5 lg:grid-cols-3">
                  <div>
                    <h3 className="font-bold">1. Ready to dispatch ({toDispatch.length})</h3>
                    <p className="mt-0.5 text-[13px] text-neutral-600">{toDispatch.length ? 'Oldest first. COD: call the customer before dispatch.' : 'No order is waiting for dispatch.'}</p>
                    {balanceDue.length > 0 && (
                      <p className="mt-0.5 text-[13px] text-neutral-600">
                        {balanceDue.length} more {balanceDue.length === 1 ? 'order waits' : 'orders wait'} for the balance payment ({formatINR(data.kpis.balancePendingAmount)}).
                      </p>
                    )}
                    {toDispatch.slice(0, 3).map((o) => (
                      <div key={o.id} className="mt-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-sm font-bold">
                            {o.orderNumber}
                            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${o.paymentStatus === 'paid' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-300 bg-amber-50 text-amber-800'}`}>
                              {o.paymentStatus === 'paid' ? 'PAID' : o.paymentMethod === 'cod' ? 'COD' : 'UNPAID'}
                            </span>
                          </div>
                          <div className="truncate text-[13px] text-neutral-600">{o.customerName} · {o.shippingAddress.city} · {formatINR(o.totalInr)}</div>
                        </div>
                        <button type="button" onClick={() => openDispatch(o)} className="shrink-0 rounded-full bg-[#101419] px-4 py-2 text-[13px] font-bold text-white cursor-pointer">Dispatch</button>
                      </div>
                    ))}
                  </div>
                  <div>
                    <h3 className="font-bold">2. On the way ({onTheWay.length})</h3>
                    <p className="mt-0.5 text-[13px] text-neutral-600">{onTheWay.length ? 'Dispatched, not delivered yet.' : 'No order is on the way.'}</p>
                    {onTheWay.slice(0, 3).map((o) => (
                      <div key={o.id} className="mt-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-bold">{o.orderNumber}</div>
                          <div className="truncate text-[13px] text-neutral-600">{o.customerName} · {o.shippingAddress.city} · {o.courierPartner || 'Courier not set'}</div>
                        </div>
                        <button type="button" onClick={() => onOpenDoc('shipping_label', o)} className="shrink-0 rounded-full border border-neutral-300 px-4 py-2 text-[13px] font-bold cursor-pointer">Label</button>
                      </div>
                    ))}
                  </div>
                  <div>
                    <h3 className="font-bold">3. Low stock ({lowStock.length})</h3>
                    <p className="mt-0.5 text-[13px] text-neutral-600">{lowStock.length ? 'At or below the alert level. Reorder these first.' : 'All products are above the alert level.'}</p>
                    {lowStock.slice(0, 3).map((p) => (
                      <div key={p.id} className="mt-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-bold">{p.name}</div>
                          <div className="text-[13px] text-neutral-600">{p.sku}</div>
                        </div>
                        <span className="shrink-0 rounded-full border border-red-200 bg-red-50 px-3 py-1 text-[13px] font-bold text-[#C01818]">{p.stockAvailable} left</span>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-extrabold text-[#101419]">Sales, Revenue & Fulfillment Overview</h2>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportReport('sales')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#101419] px-3.5 py-2 text-xs font-bold text-[#FFC107] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Sales CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportReport('inventory')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-xs font-bold text-[#101419] cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Inventory CSV
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {[
                  { label: 'Total Revenue', val: formatINR(data.kpis.totalRevenue) },
                  { label: 'Payment Awaited (not in revenue)', val: formatINR(data.kpis.awaitingPaymentAmount) },
                  { label: 'Gross Profit (Est.)', val: formatINR(data.kpis.grossProfit) },
                  { label: 'Total Orders', val: String(data.kpis.totalOrders) },
                  { label: 'Units Sold', val: String(data.kpis.totalSales) },
                  { label: 'Pending / Active', val: String(data.kpis.pendingOrders) },
                  { label: 'Delivered Orders', val: String(data.kpis.deliveredOrders) },
                  { label: 'Return Orders', val: String(data.kpis.returnOrders) },
                  { label: 'Low-Stock SKUs', val: String(data.kpis.lowStockCount) },
                ].map((k) => (
                  <div key={k.label} className="rounded-xl border border-neutral-200 bg-white p-4">
                    <div className="text-xs text-neutral-500">{k.label}</div>
                    <div className="mt-1 font-mono text-xl font-extrabold text-[#101419] tabular-nums">{k.val}</div>
                  </div>
                ))}
              </div>

              {/* Payment Reconciliation Summary */}
              <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
                <h3 className="text-sm font-extrabold text-[#101419]">Payment & COD Settlement Report</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div className="rounded-lg bg-[#F5F6F8] p-4">
                    <div className="text-neutral-500">Paid Online</div>
                    <div className="font-mono text-lg font-extrabold text-[#101419]">{formatINR(data.kpis.paidOnlineRevenue)}</div>
                  </div>
                  <div className="rounded-lg bg-[#F5F6F8] p-4">
                    <div className="text-neutral-500">COD Pending Settlement</div>
                    <div className="font-mono text-lg font-extrabold text-[#FF8500]">{formatINR(data.kpis.codPendingAmount)}</div>
                  </div>
                  <div className="rounded-lg bg-[#F5F6F8] p-4">
                    <div className="text-neutral-500">COD Settled</div>
                    <div className="font-mono text-lg font-extrabold text-emerald-700">{formatINR(data.kpis.codSettledAmount)}</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {data && section === 'products' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-extrabold text-[#101419]">Product Catalog Management ({data.products.length})</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportReport('products')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-xs font-bold text-[#101419] hover:bg-neutral-50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Products CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowBulkCsv(!showBulkCsv);
                      setShowAddProduct(false);
                      setEditingProduct(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#101419] px-3.5 py-2 text-xs font-bold text-[#FFC107] hover:bg-[#1e2630] cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {showBulkCsv ? 'Close Bulk CSV' : 'Bulk Import CSV'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setClearDemoConfirm(!clearDemoConfirm)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-bold text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear Demo Products
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddProduct(!showAddProduct);
                      setShowBulkCsv(false);
                      setEditingProduct(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFC107] px-4 py-2 text-xs font-extrabold text-[#101419] cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                    Add New Product
                  </button>
                </div>
              </div>

              {/* Bulk CSV Import (Top Toolbar Drawer) */}
              {showBulkCsv && (
                <div className="rounded-xl border-2 border-[#101419] bg-white p-6 space-y-4 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-extrabold text-[#101419] flex items-center gap-2">
                        <FileSpreadsheet className="h-4 w-4 text-[#FFC107]" />
                        Bulk Product Listing &amp; Inventory via CSV
                      </h3>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        Upload a <span className="font-mono">.csv</span> file or edit exported products in Excel/Google Sheets. Multiple images in <span className="font-mono">imageUrl</span> use <span className="font-mono">|</span>. Blank columns preserve existing product values.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFC107] px-3 py-2 font-extrabold text-[#101419] hover:bg-[#E5AC00] cursor-pointer">
                        <Upload className="h-3.5 w-3.5" />
                        Upload .CSV File
                        <input type="file" accept=".csv,text/csv" className="sr-only" onChange={handleCsvFileSelect} />
                      </label>
                      <button
                        type="button"
                        onClick={handleDownloadSampleCsv}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-2 font-bold text-[#101419] hover:bg-neutral-50 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Sample CSV
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportReport('products')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 font-bold text-[#101419] hover:bg-neutral-100 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Export Current ({data.products.length})
                      </button>
                    </div>
                  </div>

                  {csvFileName && (
                    <div className="flex items-center justify-between rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] text-[#101419]">
                      <span>
                        Loaded file: <strong>{csvFileName}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCsvFileName('');
                          setCsvText(SAMPLE_CSV_TEXT);
                          setCsvResult(null);
                        }}
                        className="font-bold text-red-700 hover:underline cursor-pointer"
                      >
                        Reset
                      </button>
                    </div>
                  )}

                  <div className="rounded-lg bg-neutral-50 border border-neutral-200 px-3 py-2 text-[11px] text-neutral-600 space-y-1">
                    <p>
                      <strong className="text-[#101419]">categorySlug:</strong>{' '}
                      <span className="font-mono">{data.categories.map((c) => c.slug).join(', ')}</span>
                    </p>
                    <p>
                      <strong className="text-[#101419]">brandSlug:</strong>{' '}
                      <span className="font-mono">{data.brands.map((b) => b.slug).join(', ')}</span>
                    </p>
                  </div>

                  <textarea
                    rows={6}
                    value={csvText}
                    onChange={(e) => {
                      setCsvText(e.target.value);
                      setCsvResult(null);
                    }}
                    className="w-full rounded-lg border border-neutral-300 p-3 font-mono text-[11px] leading-relaxed"
                  />

                  {csvResult && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[11px] text-emerald-900 space-y-1">
                      <p className="font-bold">
                        Import complete: {csvResult.created} created, {csvResult.updated} updated, {csvResult.skipped} skipped.
                      </p>
                      {csvResult.errors && csvResult.errors.length > 0 && (
                        <ul className="list-disc list-inside text-amber-800 space-y-0.5">
                          {csvResult.errors.map((errMsg, idx) => (
                            <li key={idx}>{errMsg}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={csvImporting}
                      onClick={handleBulkCsvImport}
                      className="rounded-lg bg-[#101419] px-4 py-2 font-bold text-[#FFC107] hover:bg-[#1e2630] disabled:opacity-60 cursor-pointer"
                    >
                      {csvImporting ? 'Importing CSV…' : 'Import / Update CSV Rows'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowBulkCsv(false)}
                      className="rounded-lg border border-neutral-300 bg-white px-4 py-2 font-bold text-neutral-700 hover:bg-neutral-50 cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </div>
              )}

              {clearDemoConfirm && (
                <div className="rounded-xl border-2 border-red-300 bg-red-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-extrabold text-red-900">Clear Sample / Demo Catalog Products</div>
                    <p className="text-red-700 mt-0.5">
                      Choose to remove only seeded demo products (SKUs starting with <span className="font-mono">MCZ-</span>) or clear every product in the catalog so you can start completely fresh.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleClearDemoProducts('demo')}
                      className="rounded-lg bg-red-600 px-3.5 py-2 font-bold text-white hover:bg-red-700 cursor-pointer"
                    >
                      Clear Demo SKUs (MCZ-*)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleClearDemoProducts('all')}
                      className="rounded-lg bg-[#101419] px-3.5 py-2 font-bold text-white hover:bg-neutral-800 cursor-pointer"
                    >
                      Delete ALL Products
                    </button>
                    <button
                      type="button"
                      onClick={() => setClearDemoConfirm(false)}
                      className="rounded-lg border border-neutral-300 bg-white px-3 py-2 font-bold text-neutral-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Edit Existing Product Full Panel */}
              {editingProduct && (
                <form onSubmit={handleSaveEditedProduct} className="rounded-xl border-2 border-[#FFC107] bg-[#FFFBEB] p-6 space-y-5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-3">
                    <div>
                      <h3 className="text-base font-extrabold text-[#101419]">Edit Product: {editingProduct.name}</h3>
                      <div className="font-mono text-[11px] text-neutral-600">ID #{editingProduct.id} · SKU {editingProduct.sku}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingProduct(null)}
                      className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-bold text-neutral-700 cursor-pointer"
                    >
                      Close Editor
                    </button>
                  </div>

                  {/* Basic Details */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="font-bold text-neutral-700">SKU *</label>
                      <input
                        required
                        value={editingProduct.sku}
                        onChange={(e) => setEditingProduct({ ...editingProduct, sku: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono uppercase"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Model Number *</label>
                      <input
                        required
                        value={editingProduct.modelNumber}
                        onChange={(e) => setEditingProduct({ ...editingProduct, modelNumber: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Product Name *</label>
                      <input
                        required
                        value={editingProduct.name}
                        onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Category</label>
                      <select
                        value={editingProduct.categoryId}
                        onChange={(e) => setEditingProduct({ ...editingProduct, categoryId: Number(e.target.value), subcategorySlug: '' })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      >
                        {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Subcategory</label>
                      <select
                        value={editingProduct.subcategorySlug}
                        onChange={(e) => setEditingProduct({ ...editingProduct, subcategorySlug: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      >
                        <option value="">-- Select Subcategory --</option>
                        {(data.categories.find((c) => c.id === editingProduct.categoryId)?.subcategories || []).map((s) => (
                          <option key={s.slug} value={s.slug}>{s.name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Brand</label>
                      <select
                        value={editingProduct.brandId}
                        onChange={(e) => setEditingProduct({ ...editingProduct, brandId: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      >
                        {data.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                      </select>
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">MRP (₹)</label>
                      <input
                        type="number"
                        required
                        value={editingProduct.mrpInr}
                        onChange={(e) => setEditingProduct({ ...editingProduct, mrpInr: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Selling Price (₹, 0 = Price on request)</label>
                      <input
                        type="number"
                        required
                        value={editingProduct.sellingPriceInr}
                        onChange={(e) => setEditingProduct({ ...editingProduct, sellingPriceInr: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Purchase Price (₹)</label>
                      <input
                        type="number"
                        value={editingProduct.purchasePriceInr}
                        onChange={(e) => setEditingProduct({ ...editingProduct, purchasePriceInr: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">HSN Code</label>
                      <input
                        value={editingProduct.hsnCode}
                        onChange={(e) => setEditingProduct({ ...editingProduct, hsnCode: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">GST %</label>
                      <input
                        type="number"
                        value={editingProduct.gstRate}
                        onChange={(e) => setEditingProduct({ ...editingProduct, gstRate: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Stock Available</label>
                      <input
                        type="number"
                        readOnly={editingProduct.variants.length > 0}
                        title={editingProduct.variants.length > 0 ? 'Total of the variant stock below' : undefined}
                        value={
                          editingProduct.variants.length > 0
                            ? editingProduct.variants.reduce((sum, v) => sum + v.stock, 0)
                            : editingProduct.stockAvailable
                        }
                        onChange={(e) => setEditingProduct({ ...editingProduct, stockAvailable: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Capacity Spec</label>
                      <input
                        value={editingProduct.capacitySpec}
                        onChange={(e) => setEditingProduct({ ...editingProduct, capacitySpec: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Motor Power Spec</label>
                      <input
                        value={editingProduct.motorPowerSpec}
                        onChange={(e) => setEditingProduct({ ...editingProduct, motorPowerSpec: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Weight (Kg)</label>
                      <input
                        type="number"
                        value={editingProduct.weightKg}
                        onChange={(e) => setEditingProduct({ ...editingProduct, weightKg: Number(e.target.value) })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Dimensions</label>
                      <input
                        value={editingProduct.dimensions}
                        onChange={(e) => setEditingProduct({ ...editingProduct, dimensions: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Warranty Info</label>
                      <input
                        value={editingProduct.warrantyInfo}
                        onChange={(e) => setEditingProduct({ ...editingProduct, warrantyInfo: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="font-bold text-neutral-700">Returns Info (shown on the product page)</label>
                      <input
                        value={editingProduct.returnPolicyInfo}
                        onChange={(e) => setEditingProduct({ ...editingProduct, returnPolicyInfo: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Video URL (Optional)</label>
                      <input
                        value={editingProduct.videoUrl}
                        onChange={(e) => setEditingProduct({ ...editingProduct, videoUrl: e.target.value })}
                        placeholder="https://youtube.com/..."
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="font-bold text-neutral-700">Short Description</label>
                      <input
                        value={editingProduct.shortDescription}
                        onChange={(e) => setEditingProduct({ ...editingProduct, shortDescription: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="font-bold text-neutral-700">Full Description</label>
                      <textarea
                        rows={3}
                        value={editingProduct.description}
                        onChange={(e) => setEditingProduct({ ...editingProduct, description: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      />
                    </div>
                  </div>

                  {/* Product Images URL & File Upload */}
                  <div className="rounded-xl border border-amber-200 bg-white p-4 space-y-3">
                    <div className="font-extrabold text-[#101419] flex items-center gap-1.5">
                      <ImagePlus className="h-4 w-4 text-[#FF8500]" />
                      Product Images (URL or Upload)
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        value={editProdImgUrl}
                        onChange={(e) => setEditProdImgUrl(e.target.value)}
                        placeholder="Paste image URL (https://... or /src/assets/...)"
                        className="flex-1 min-w-[200px] rounded-lg border border-neutral-300 px-3 py-2 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!editProdImgUrl.trim()) return;
                          setEditingProduct({
                            ...editingProduct,
                            images: [...editingProduct.images, editProdImgUrl.trim()],
                          });
                          setEditProdImgUrl('');
                        }}
                        className="rounded-lg bg-[#101419] px-3.5 py-2 font-bold text-[#FFC107] cursor-pointer"
                      >
                        + Add URL
                      </button>
                      <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#101419] px-3.5 py-2 font-bold text-[#101419] hover:bg-[#F5F6F8] cursor-pointer">
                        <Upload className="h-3.5 w-3.5" />
                        Upload Image
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            const url = await readImageFileAsDataUrl(f);
                            setEditingProduct({ ...editingProduct, images: [...editingProduct.images, url] });
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                    <div className="flex flex-wrap gap-3">
                      {editingProduct.images.map((imgUrl, idx) => (
                        <div key={`${idx}-${imgUrl.slice(0, 24)}`} className="rounded-lg border border-neutral-200 bg-[#F5F6F8] p-2 w-28 space-y-1.5">
                          <img src={imgUrl} alt="" className="h-20 w-full rounded object-contain bg-white" />
                          <div className="flex items-center justify-between gap-1 text-[10px]">
                            {idx === 0 ? (
                              <span className="font-bold text-emerald-700">Main</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  const next = [...editingProduct.images];
                                  const [moved] = next.splice(idx, 1);
                                  next.unshift(moved);
                                  setEditingProduct({ ...editingProduct, images: next });
                                }}
                                className="font-bold text-[#101419] underline cursor-pointer"
                              >
                                Set Main
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setEditingProduct({
                                  ...editingProduct,
                                  images: editingProduct.images.filter((_, i) => i !== idx),
                                })
                              }
                              className="text-red-600 font-bold cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Product Variants & Pricing */}
                  <div className="rounded-xl border border-amber-200 bg-white p-4 space-y-3">
                    <div className="font-extrabold text-[#101419]">
                      Product Variants &amp; Variant Pricing ({editingProduct.variants.length})
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                      <input
                        placeholder="Label (e.g. 3 HP)"
                        value={editProdVar.label}
                        onChange={(e) => setEditProdVar({ ...editProdVar, label: e.target.value })}
                        className="rounded border border-neutral-300 px-2.5 py-1.5"
                      />
                      <input
                        placeholder="SKU Suffix"
                        value={editProdVar.skuSuffix}
                        onChange={(e) => setEditProdVar({ ...editProdVar, skuSuffix: e.target.value })}
                        className="rounded border border-neutral-300 px-2.5 py-1.5 font-mono uppercase"
                      />
                      <input
                        placeholder="Capacity"
                        value={editProdVar.capacity}
                        onChange={(e) => setEditProdVar({ ...editProdVar, capacity: e.target.value })}
                        className="rounded border border-neutral-300 px-2.5 py-1.5"
                      />
                      <input
                        type="number"
                        placeholder="Variant Price ₹"
                        value={editProdVar.priceInr || editingProduct.sellingPriceInr}
                        onChange={(e) => setEditProdVar({ ...editProdVar, priceInr: Number(e.target.value) })}
                        className="rounded border border-neutral-300 px-2.5 py-1.5 font-mono"
                      />
                      <input
                        type="number"
                        placeholder="Stock"
                        value={editProdVar.stock}
                        onChange={(e) => setEditProdVar({ ...editProdVar, stock: Number(e.target.value) })}
                        className="rounded border border-neutral-300 px-2.5 py-1.5 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!editProdVar.label.trim()) return;
                          const targetPrice = editProdVar.priceInr || editingProduct.sellingPriceInr;
                          const nextVar: ProductVariant = {
                            id: `var-${Date.now()}`,
                            label: editProdVar.label.trim(),
                            skuSuffix: (editProdVar.skuSuffix || editProdVar.label).trim().toUpperCase().replace(/[^A-Z0-9]+/g, ''),
                            capacity: editProdVar.capacity.trim() || undefined,
                            motorPower: editProdVar.motorPower.trim() || undefined,
                            priceDeltaInr: targetPrice - editingProduct.sellingPriceInr,
                            stock: Number(editProdVar.stock) || 0,
                          };
                          setEditingProduct({ ...editingProduct, variants: [...editingProduct.variants, nextVar] });
                          setEditProdVar({ label: '', skuSuffix: '', capacity: '', motorPower: '', priceInr: editingProduct.sellingPriceInr, stock: 10 });
                        }}
                        className="rounded bg-[#101419] px-3 py-1.5 font-bold text-[#FFC107] cursor-pointer"
                      >
                        + Add Variant
                      </button>
                    </div>
                    {editingProduct.variants.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        {editingProduct.variants.map((v, idx) => (
                          <div key={`${v.id}-${idx}`} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center bg-[#F5F6F8] p-2 rounded">
                            <input
                              value={v.label}
                              onChange={(e) => {
                                const next = [...editingProduct.variants];
                                next[idx] = { ...v, label: e.target.value };
                                setEditingProduct({ ...editingProduct, variants: next });
                              }}
                              className="rounded border border-neutral-300 bg-white px-2 py-1"
                            />
                            <input
                              value={v.skuSuffix}
                              onChange={(e) => {
                                const next = [...editingProduct.variants];
                                next[idx] = { ...v, skuSuffix: e.target.value };
                                setEditingProduct({ ...editingProduct, variants: next });
                              }}
                              className="rounded border border-neutral-300 bg-white px-2 py-1 font-mono"
                            />
                            <input
                              value={v.capacity || ''}
                              placeholder="Capacity"
                              onChange={(e) => {
                                const next = [...editingProduct.variants];
                                next[idx] = { ...v, capacity: e.target.value };
                                setEditingProduct({ ...editingProduct, variants: next });
                              }}
                              className="rounded border border-neutral-300 bg-white px-2 py-1"
                            />
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] text-neutral-500">₹</span>
                              <input
                                type="number"
                                value={editingProduct.sellingPriceInr + v.priceDeltaInr}
                                onChange={(e) => {
                                  const next = [...editingProduct.variants];
                                  next[idx] = { ...v, priceDeltaInr: Number(e.target.value) - editingProduct.sellingPriceInr };
                                  setEditingProduct({ ...editingProduct, variants: next });
                                }}
                                className="w-full rounded border border-neutral-300 bg-white px-2 py-1 font-mono"
                              />
                            </div>
                            <input
                              type="number"
                              value={v.stock}
                              onChange={(e) => {
                                const next = [...editingProduct.variants];
                                next[idx] = { ...v, stock: Number(e.target.value) };
                                setEditingProduct({ ...editingProduct, variants: next });
                              }}
                              className="rounded border border-neutral-300 bg-white px-2 py-1 font-mono"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setEditingProduct({
                                  ...editingProduct,
                                  variants: editingProduct.variants.filter((_, i) => i !== idx),
                                })
                              }
                              className="text-red-600 font-bold text-left px-2 cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Key Specifications */}
                  <div className="rounded-xl border border-amber-200 bg-white p-4 space-y-2">
                    <div className="font-extrabold text-[#101419]">Technical Specifications ({editingProduct.specs.length})</div>
                    <div className="flex gap-2">
                      <input
                        placeholder="Spec Name (e.g. Drum Capacity)"
                        value={editSpecKey}
                        onChange={(e) => setEditSpecKey(e.target.value)}
                        className="flex-1 rounded border border-neutral-300 px-2.5 py-1.5"
                      />
                      <input
                        placeholder="Value (e.g. 250 LTR)"
                        value={editSpecVal}
                        onChange={(e) => setEditSpecVal(e.target.value)}
                        className="flex-1 rounded border border-neutral-300 px-2.5 py-1.5"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!editSpecKey.trim() || !editSpecVal.trim()) return;
                          setEditingProduct({
                            ...editingProduct,
                            specs: [...editingProduct.specs, { key: editSpecKey.trim(), value: editSpecVal.trim() }],
                          });
                          setEditSpecKey('');
                          setEditSpecVal('');
                        }}
                        className="rounded bg-[#101419] px-3 py-1.5 font-bold text-[#FFC107] cursor-pointer"
                      >
                        + Add Spec
                      </button>
                    </div>
                    {editingProduct.specs.map((sp, idx) => (
                      <div key={`${sp.key}-${idx}`} className="flex gap-2 items-center">
                        <input
                          value={sp.key}
                          onChange={(e) => {
                            const next = [...editingProduct.specs];
                            next[idx] = { ...sp, key: e.target.value };
                            setEditingProduct({ ...editingProduct, specs: next });
                          }}
                          className="flex-1 rounded border border-neutral-300 px-2 py-1"
                        />
                        <input
                          value={sp.value}
                          onChange={(e) => {
                            const next = [...editingProduct.specs];
                            next[idx] = { ...sp, value: e.target.value };
                            setEditingProduct({ ...editingProduct, specs: next });
                          }}
                          className="flex-1 rounded border border-neutral-300 px-2 py-1"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setEditingProduct({
                              ...editingProduct,
                              specs: editingProduct.specs.filter((_, i) => i !== idx),
                            })
                          }
                          className="text-red-600 p-1 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* SEO Settings & Live Google Preview */}
                  {(() => {
                    const seoTitleVal = editingProduct.seoTitle || '';
                    const seoDescVal = editingProduct.seoDescription || '';
                    const titleLen = seoTitleVal.trim().length;
                    const descLen = seoDescVal.trim().length;
                    const previewTitle = seoTitleVal.trim() || `${editingProduct.name} | IND First Choice`;
                    const previewDesc =
                      seoDescVal.trim() ||
                      editingProduct.shortDescription ||
                      `Buy ${editingProduct.name} online at best price in India with GST invoice and pan-India delivery.`;
                    const titleOk = titleLen >= 30 && titleLen <= 60;
                    const descOk = descLen >= 120 && descLen <= 160;
                    return (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-extrabold text-[#101419]">
                            <Globe className="h-4 w-4 text-blue-600" />
                            SEO Settings &amp; Google Search Preview
                          </div>
                          <span className="text-[11px] text-neutral-500">
                            Recommended: Title 30–60 chars · Description 120–160 chars
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="font-bold text-neutral-700">URL Slug</label>
                            <input
                              value={editingProduct.slug}
                              onChange={(e) =>
                                setEditingProduct({
                                  ...editingProduct,
                                  slug: e.target.value
                                    .toLowerCase()
                                    .replace(/[^a-z0-9-]+/g, '-')
                                    .replace(/^-+|-+$/g, ''),
                                })
                              }
                              placeholder="e.g. hydraulic-pallet-truck-3-ton"
                              className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-[11px]"
                            />
                          </div>
                          <div>
                            <div className="flex items-center justify-between">
                              <label className="font-bold text-neutral-700">SEO Title</label>
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  titleLen === 0
                                    ? 'bg-neutral-200 text-neutral-600'
                                    : titleOk
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {titleLen}/60 chars
                              </span>
                            </div>
                            <input
                              value={seoTitleVal}
                              maxLength={120}
                              onChange={(e) => setEditingProduct({ ...editingProduct, seoTitle: e.target.value })}
                              placeholder={`${editingProduct.name} | IND First Choice`}
                              className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5"
                            />
                          </div>
                        </div>
                        <div>
                          <div className="flex items-center justify-between">
                            <label className="font-bold text-neutral-700">SEO Meta Description</label>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                descLen === 0
                                  ? 'bg-neutral-200 text-neutral-600'
                                  : descOk
                                  ? 'bg-emerald-100 text-emerald-700'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {descLen}/160 chars
                            </span>
                          </div>
                          <textarea
                            rows={2}
                            maxLength={260}
                            value={seoDescVal}
                            onChange={(e) => setEditingProduct({ ...editingProduct, seoDescription: e.target.value })}
                            placeholder="Brief keyword-rich summary with price, warranty, and India delivery..."
                            className="mt-1 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5"
                          />
                        </div>
                        <div className="rounded-lg border border-neutral-200 bg-white p-3 space-y-0.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                            Google Search Snippet Preview
                          </div>
                          <div className="text-[11px] text-emerald-700 truncate">
                            {window.location.origin}/product/{editingProduct.slug || 'product-slug'}
                          </div>
                          <div className="text-sm font-semibold text-[#1a0dab] leading-snug line-clamp-1">
                            {previewTitle}
                          </div>
                          <div className="text-[11px] text-neutral-600 leading-relaxed line-clamp-2">
                            {previewDesc}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Flags & Save */}
                  <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-amber-200">
                    <div className="flex flex-wrap gap-4 font-bold text-[#101419]">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editingProduct.isActive}
                          onChange={(e) => setEditingProduct({ ...editingProduct, isActive: e.target.checked })}
                        />
                        Active / Visible
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editingProduct.isBestSeller}
                          onChange={(e) => setEditingProduct({ ...editingProduct, isBestSeller: e.target.checked })}
                        />
                        Best Seller
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editingProduct.isFeatured}
                          onChange={(e) => setEditingProduct({ ...editingProduct, isFeatured: e.target.checked })}
                        />
                        Top Selling (home page)
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editingProduct.isNewArrival}
                          onChange={(e) => setEditingProduct({ ...editingProduct, isNewArrival: e.target.checked })}
                        />
                        New Arrival
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editingProduct.isDeal}
                          onChange={(e) => setEditingProduct({ ...editingProduct, isDeal: e.target.checked })}
                        />
                        Deal / Offer
                      </label>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingProduct(null)}
                        className="rounded-lg border border-neutral-300 bg-white px-4 py-2 font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="rounded-lg bg-[#FFC107] px-5 py-2 font-extrabold text-[#101419] hover:bg-[#E5AC00] cursor-pointer"
                      >
                        Save Product Changes
                      </button>
                    </div>
                  </div>
                </form>
              )}

              {showAddProduct && (
                <form onSubmit={handleCreateProduct} className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4 text-xs">
                  <h3 className="text-sm font-extrabold">Create Product SKU</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input required placeholder="SKU *" value={newProd.sku} onChange={(e) => setNewProd({ ...newProd, sku: e.target.value })} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono uppercase" />
                    <input required placeholder="Model Number *" value={newProd.modelNumber} onChange={(e) => setNewProd({ ...newProd, modelNumber: e.target.value })} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                    <input required placeholder="Product Name *" value={newProd.name} onChange={(e) => setNewProd({ ...newProd, name: e.target.value })} className="rounded-lg border border-neutral-300 px-3 py-2" />
                    <select value={newProd.categoryId} onChange={(e) => setNewProd({ ...newProd, categoryId: Number(e.target.value), subcategorySlug: '' })} className="rounded-lg border border-neutral-300 px-3 py-2">
                      {data.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                    <select value={newProd.subcategorySlug} onChange={(e) => setNewProd({ ...newProd, subcategorySlug: e.target.value })} className="rounded-lg border border-neutral-300 px-3 py-2">
                      <option value="">-- Subcategory (Optional) --</option>
                      {(data.categories.find((c) => c.id === newProd.categoryId)?.subcategories || []).map((s) => (
                        <option key={s.slug} value={s.slug}>{s.name}</option>
                      ))}
                    </select>
                    <select value={newProd.brandId} onChange={(e) => setNewProd({ ...newProd, brandId: Number(e.target.value) })} className="rounded-lg border border-neutral-300 px-3 py-2">
                      {data.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                    </select>
                    <input placeholder="HSN Code" value={newProd.hsnCode} onChange={(e) => setNewProd({ ...newProd, hsnCode: e.target.value })} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                    <input type="number" placeholder="MRP INR" value={newProd.mrpInr} onChange={(e) => setNewProd({ ...newProd, mrpInr: Number(e.target.value) })} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                    <input type="number" placeholder="Selling Price INR (0 = Price on request)" title="0 = Price on request" value={newProd.sellingPriceInr} onChange={(e) => setNewProd({ ...newProd, sellingPriceInr: Number(e.target.value) })} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                    <input type="number" placeholder="Purchase Price INR" value={newProd.purchasePriceInr} onChange={(e) => setNewProd({ ...newProd, purchasePriceInr: Number(e.target.value) })} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                    <input placeholder="Capacity (e.g. 2 Ton)" value={newProd.capacitySpec} onChange={(e) => setNewProd({ ...newProd, capacitySpec: e.target.value })} className="rounded-lg border border-neutral-300 px-3 py-2" />
                    <input placeholder="Motor Power (e.g. 2 HP)" value={newProd.motorPowerSpec} onChange={(e) => setNewProd({ ...newProd, motorPowerSpec: e.target.value })} className="rounded-lg border border-neutral-300 px-3 py-2" />
                    <input type="number" placeholder="GST %" value={newProd.gstRate} onChange={(e) => setNewProd({ ...newProd, gstRate: Number(e.target.value) })} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                    <input type="number" placeholder="Initial Stock" value={newProd.stockAvailable} onChange={(e) => setNewProd({ ...newProd, stockAvailable: Number(e.target.value) })} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                    <input placeholder="Warranty Info" value={newProd.warrantyInfo} onChange={(e) => setNewProd({ ...newProd, warrantyInfo: e.target.value })} className="rounded-lg border border-neutral-300 px-3 py-2" />
                  </div>
                  <input placeholder="Short Description" value={newProd.shortDescription} onChange={(e) => setNewProd({ ...newProd, shortDescription: e.target.value })} className="w-full rounded-lg border border-neutral-300 px-3 py-2" />
                  <textarea rows={2} placeholder="Full Description" value={newProd.description} onChange={(e) => setNewProd({ ...newProd, description: e.target.value })} className="w-full rounded-lg border border-neutral-300 px-3 py-2" />

                  {/* Images for New Product */}
                  <div className="rounded-lg border border-neutral-200 bg-[#F5F6F8] p-3 space-y-2">
                    <div className="font-bold text-[#101419]">Product Images (URL or Upload)</div>
                    <div className="flex flex-wrap gap-2">
                      <input
                        value={newProdImgUrl}
                        onChange={(e) => setNewProdImgUrl(e.target.value)}
                        placeholder="Paste image URL (https://...)"
                        className="flex-1 min-w-[200px] rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!newProdImgUrl.trim()) return;
                          setNewProd({ ...newProd, images: [...newProd.images, newProdImgUrl.trim()] });
                          setNewProdImgUrl('');
                        }}
                        className="rounded-lg bg-[#101419] px-3 py-1.5 font-bold text-[#FFC107] cursor-pointer"
                      >
                        + Add Image URL
                      </button>
                      <label className="inline-flex items-center gap-1 rounded-lg border border-[#101419] bg-white px-3 py-1.5 font-bold cursor-pointer">
                        <Upload className="h-3.5 w-3.5" />
                        Upload
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            const url = await readImageFileAsDataUrl(f);
                            setNewProd({ ...newProd, images: [...newProd.images, url] });
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>
                    {newProd.images.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {newProd.images.map((u, idx) => (
                          <div key={idx} className="relative rounded border border-neutral-300 bg-white p-1">
                            <img src={u} alt="" className="h-14 w-14 object-contain" />
                            <button
                              type="button"
                              onClick={() => setNewProd({ ...newProd, images: newProd.images.filter((_, i) => i !== idx) })}
                              className="block w-full text-[10px] text-red-600 font-bold cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Variants & Price for New Product */}
                  <div className="rounded-lg border border-neutral-200 bg-[#F5F6F8] p-3 space-y-2">
                    <div className="font-bold text-[#101419]">Variants &amp; Prices (Optional)</div>
                    <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                      <input placeholder="Label (e.g. 250L)" value={newProdVar.label} onChange={(e) => setNewProdVar({ ...newProdVar, label: e.target.value })} className="rounded border border-neutral-300 bg-white px-2 py-1.5" />
                      <input placeholder="SKU Suffix" value={newProdVar.skuSuffix} onChange={(e) => setNewProdVar({ ...newProdVar, skuSuffix: e.target.value })} className="rounded border border-neutral-300 bg-white px-2 py-1.5 font-mono uppercase" />
                      <input placeholder="Capacity" value={newProdVar.capacity} onChange={(e) => setNewProdVar({ ...newProdVar, capacity: e.target.value })} className="rounded border border-neutral-300 bg-white px-2 py-1.5" />
                      <input type="number" placeholder="Price ₹" value={newProdVar.priceInr} onChange={(e) => setNewProdVar({ ...newProdVar, priceInr: Number(e.target.value) })} className="rounded border border-neutral-300 bg-white px-2 py-1.5 font-mono" />
                      <input type="number" placeholder="Stock" value={newProdVar.stock} onChange={(e) => setNewProdVar({ ...newProdVar, stock: Number(e.target.value) })} className="rounded border border-neutral-300 bg-white px-2 py-1.5 font-mono" />
                      <button
                        type="button"
                        onClick={() => {
                          if (!newProdVar.label.trim()) return;
                          const nextVar: ProductVariant = {
                            id: `var-${Date.now()}`,
                            label: newProdVar.label.trim(),
                            skuSuffix: (newProdVar.skuSuffix || newProdVar.label).trim().toUpperCase().replace(/[^A-Z0-9]+/g, ''),
                            capacity: newProdVar.capacity.trim() || undefined,
                            priceDeltaInr: (Number(newProdVar.priceInr) || newProd.sellingPriceInr) - newProd.sellingPriceInr,
                            stock: Number(newProdVar.stock) || 0,
                          };
                          setNewProd({ ...newProd, variants: [...newProd.variants, nextVar] });
                          setNewProdVar({ label: '', skuSuffix: '', capacity: '', motorPower: '', priceInr: newProd.sellingPriceInr, stock: 10 });
                        }}
                        className="rounded bg-[#101419] px-2.5 py-1.5 font-bold text-[#FFC107] cursor-pointer"
                      >
                        + Variant
                      </button>
                    </div>
                    {newProd.variants.map((v, idx) => (
                      <div key={idx} className="flex items-center justify-between rounded bg-white px-3 py-1.5 border border-neutral-200">
                        <span>
                          <strong>{v.label}</strong> ({v.skuSuffix}) · {formatINR(newProd.sellingPriceInr + v.priceDeltaInr)} · Stock {v.stock}
                        </span>
                        <button
                          type="button"
                          onClick={() => setNewProd({ ...newProd, variants: newProd.variants.filter((_, i) => i !== idx) })}
                          className="text-red-600 font-bold cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap gap-4 font-bold text-[#101419]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={newProd.isBestSeller} onChange={(e) => setNewProd({ ...newProd, isBestSeller: e.target.checked })} />
                      Best Seller
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={newProd.isFeatured} onChange={(e) => setNewProd({ ...newProd, isFeatured: e.target.checked })} />
                      Top Selling (home page)
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={newProd.isNewArrival} onChange={(e) => setNewProd({ ...newProd, isNewArrival: e.target.checked })} />
                      New Arrival
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input type="checkbox" checked={newProd.isDeal} onChange={(e) => setNewProd({ ...newProd, isDeal: e.target.checked })} />
                      Deal / Offer
                    </label>
                  </div>

                  <button type="submit" className="rounded-lg bg-[#FFC107] px-5 py-2.5 font-extrabold text-[#101419] hover:bg-[#E5AC00] cursor-pointer">
                    Save Product
                  </button>
                </form>
              )}

              {/* Product List with Full Edit, Duplicate & Delete */}
              <div className="rounded-xl border border-neutral-200 bg-white overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#F5F6F8] border-b border-neutral-200">
                      <th className="p-3 text-left">Product</th>
                      <th className="p-3 text-left">SKU</th>
                      <th className="p-3 text-right">Selling (INR)</th>
                      <th className="p-3 text-right">Variants</th>
                      <th className="p-3 text-right">Stock</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {data.products.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-neutral-500">
                          No products in catalog. Click <strong>Add New Product</strong> or import via CSV below.
                        </td>
                      </tr>
                    ) : (
                      data.products.map((p) => (
                        <tr key={p.id} className={!p.isActive ? 'opacity-50' : ''}>
                          <td className="p-3">
                            <div className="flex items-center gap-3">
                              <img
                                src={p.images[0] || '/src/assets/images/cat_power_tools_1797526951614.jpg'}
                                alt={p.name}
                                className="h-10 w-10 rounded object-contain bg-[#F5F6F8] border border-neutral-200 shrink-0"
                              />
                              <div>
                                <div className="font-bold text-[#101419]">{p.name}</div>
                                <div className="text-neutral-500 font-mono">
                                  HSN {p.hsnCode} · GST {p.gstRate}% {!p.isActive ? '· HIDDEN' : ''}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="p-3 font-mono font-bold">{p.sku}</td>
                          <td className="p-3 text-right font-mono">{priceLabel(p.sellingPriceInr)}</td>
                          <td className="p-3 text-right font-mono">{p.variants.length}</td>
                          <td className="p-3 text-right font-mono">{p.stockAvailable}</td>
                          <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingProduct(p);
                                setShowAddProduct(false);
                                setEditProdImgUrl('');
                                setEditProdVar({ label: '', skuSuffix: '', capacity: '', motorPower: '', priceInr: p.sellingPriceInr, stock: 10 });
                              }}
                              className="inline-flex items-center gap-1 rounded border border-neutral-300 bg-white px-2.5 py-1 font-bold text-[#101419] hover:border-[#FFC107] hover:bg-[#FFFBEB] cursor-pointer"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDuplicateProduct(p.id)}
                              aria-label="Duplicate"
                              title="Duplicate product"
                              className="p-1.5 text-neutral-600 hover:text-[#101419] cursor-pointer"
                            >
                              <Copy className="h-3.5 w-3.5 inline" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteProduct(p.id, true)}
                              aria-label="Delete"
                              title="Delete product permanently"
                              className="p-1.5 text-neutral-500 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5 inline" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {data && section === 'categories' && (
            <div className="space-y-6">
              <div>
                {/* Manage Categories */}
                <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-extrabold text-[#101419]">Manage Categories &amp; Subcategories</h3>
                    <span className="text-[11px] text-neutral-500">{data.categories.length} categories</span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={newCatName}
                      onChange={(e) => setNewCatName(e.target.value)}
                      placeholder="New Category Name"
                      className="flex-1 rounded-lg border border-neutral-300 px-3 py-2"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!newCatName.trim()) return;
                        const res = await authFetch('/api/admin/categories', {
                          method: 'POST',
                          body: JSON.stringify({ name: newCatName }),
                        });
                        if (res.ok) {
                          setNewCatName('');
                          notify('Category added.');
                          loadDashboard();
                          onRefreshStorefront();
                        } else {
                          const err = await res.json();
                          notify(err.error || 'Could not add category.');
                        }
                      }}
                      className="rounded-lg bg-[#FFC107] px-4 py-2 font-extrabold text-[#101419] cursor-pointer"
                    >
                      Add
                    </button>
                  </div>

                  {/* Category Edit Drawer/Card */}
                  {editingCategory && (
                    <div className="rounded-xl border-2 border-[#FFC107] bg-[#FFFBEB] p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-extrabold text-[#101419]">
                          Editing Category: {editingCategory.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingCategory(null)}
                          className="text-xs font-bold text-neutral-600 hover:text-[#101419] cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="font-bold text-neutral-700">Category Name</label>
                          <input
                            value={editingCategory.name}
                            onChange={(e) => setEditingCategory({ ...editingCategory, name: e.target.value })}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-neutral-700">URL Slug</label>
                          <input
                            value={editingCategory.slug}
                            onChange={(e) => setEditingCategory({ ...editingCategory, slug: e.target.value })}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-neutral-700">Banner Title</label>
                          <input
                            value={editingCategory.bannerTitle}
                            onChange={(e) => setEditingCategory({ ...editingCategory, bannerTitle: e.target.value })}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-neutral-700">Sort Order</label>
                          <input
                            type="number"
                            value={editingCategory.sortOrder}
                            onChange={(e) =>
                              setEditingCategory({ ...editingCategory, sortOrder: Number(e.target.value) })
                            }
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="font-bold text-neutral-700">Banner Subtitle</label>
                          <input
                            value={editingCategory.bannerSubtitle}
                            onChange={(e) => setEditingCategory({ ...editingCategory, bannerSubtitle: e.target.value })}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="font-bold text-neutral-700">Category Image URL or Upload</label>
                          <div className="mt-1 flex gap-2">
                            <input
                              value={editingCategory.imageUrl}
                              onChange={(e) => setEditingCategory({ ...editingCategory, imageUrl: e.target.value })}
                              className="flex-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                            />
                            <label className="inline-flex items-center gap-1 rounded-lg border border-neutral-300 bg-white px-3 py-2 font-bold cursor-pointer">
                              <Upload className="h-3.5 w-3.5" />
                              Upload
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={async (e) => {
                                  const f = e.target.files?.[0];
                                  if (!f) return;
                                  const url = await readImageFileAsDataUrl(f);
                                  setEditingCategory({ ...editingCategory, imageUrl: url });
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          </div>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="font-bold text-neutral-700">Description</label>
                          <textarea
                            rows={2}
                            value={editingCategory.description}
                            onChange={(e) => setEditingCategory({ ...editingCategory, description: e.target.value })}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                          />
                        </div>
                      </div>

                      {/* Subcategories Editor with Images */}
                      <div className="space-y-2 border-t border-amber-200 pt-3">
                        <div className="font-bold text-[#101419]">
                          Subcategories &amp; Images ({editingCategory.subcategories.length})
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <input
                            value={newSubcatName}
                            onChange={(e) => setNewSubcatName(e.target.value)}
                            placeholder="Add Subcategory Name..."
                            className="flex-1 min-w-[130px] rounded-lg border border-neutral-300 bg-white px-3 py-1.5"
                          />
                          <input
                            value={newSubcatImgUrl}
                            onChange={(e) => setNewSubcatImgUrl(e.target.value)}
                            placeholder="Image URL (optional)"
                            className="flex-1 min-w-[140px] rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-mono"
                          />
                          <label className="inline-flex items-center gap-1 rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 font-bold cursor-pointer">
                            <Upload className="h-3.5 w-3.5" />
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={async (e) => {
                                const f = e.target.files?.[0];
                                if (!f) return;
                                const url = await readImageFileAsDataUrl(f);
                                setNewSubcatImgUrl(url);
                                e.target.value = '';
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              if (!newSubcatName.trim()) return;
                              const slug = newSubcatName
                                .trim()
                                .toLowerCase()
                                .replace(/[^a-z0-9]+/g, '-')
                                .replace(/(^-|-$)/g, '');
                              setEditingCategory({
                                ...editingCategory,
                                subcategories: [
                                  ...editingCategory.subcategories,
                                  {
                                    name: newSubcatName.trim(),
                                    slug,
                                    ...(newSubcatImgUrl.trim() ? { imageUrl: newSubcatImgUrl.trim() } : {}),
                                  },
                                ],
                              });
                              setNewSubcatName('');
                              setNewSubcatImgUrl('');
                            }}
                            className="rounded-lg bg-[#101419] px-3 py-1.5 font-bold text-[#FFC107] cursor-pointer"
                          >
                            + Add
                          </button>
                        </div>
                        <div className="max-h-60 overflow-y-auto space-y-2">
                          {editingCategory.subcategories.map((sub, idx) => (
                            <div key={`${sub.slug}-${idx}`} className="rounded border border-neutral-200 bg-white p-2 space-y-1.5">
                              <div className="flex items-center gap-2">
                                <img
                                  src={sub.imageUrl || editingCategory.imageUrl}
                                  alt={sub.name}
                                  className="h-8 w-8 rounded object-cover border border-neutral-200 shrink-0"
                                />
                                <input
                                  value={sub.name}
                                  onChange={(e) => {
                                    const next = [...editingCategory.subcategories];
                                    next[idx] = { ...sub, name: e.target.value };
                                    setEditingCategory({ ...editingCategory, subcategories: next });
                                  }}
                                  className="flex-1 rounded border border-neutral-300 bg-white px-2 py-1"
                                />
                                <input
                                  value={sub.slug}
                                  onChange={(e) => {
                                    const next = [...editingCategory.subcategories];
                                    next[idx] = { ...sub, slug: e.target.value };
                                    setEditingCategory({ ...editingCategory, subcategories: next });
                                  }}
                                  className="w-28 rounded border border-neutral-300 bg-white px-2 py-1 font-mono"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCategory({
                                      ...editingCategory,
                                      subcategories: editingCategory.subcategories.filter((_, i) => i !== idx),
                                    });
                                  }}
                                  className="rounded p-1 text-red-600 hover:bg-red-50 cursor-pointer"
                                  title="Remove subcategory"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              <div className="flex items-center gap-2">
                                <input
                                  value={sub.imageUrl || ''}
                                  placeholder="Subcategory image URL..."
                                  onChange={(e) => {
                                    const next = [...editingCategory.subcategories];
                                    next[idx] = { ...sub, imageUrl: e.target.value };
                                    setEditingCategory({ ...editingCategory, subcategories: next });
                                  }}
                                  className="flex-1 rounded border border-neutral-300 bg-[#F5F6F8] px-2 py-1 font-mono text-[11px]"
                                />
                                <label className="inline-flex items-center gap-1 rounded border border-neutral-300 px-2 py-1 text-[11px] font-bold cursor-pointer hover:bg-[#F5F6F8]">
                                  <Upload className="h-3 w-3" />
                                  Upload
                                  <input
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    onChange={async (e) => {
                                      const f = e.target.files?.[0];
                                      if (!f) return;
                                      const url = await readImageFileAsDataUrl(f);
                                      const next = [...editingCategory.subcategories];
                                      next[idx] = { ...sub, imageUrl: url };
                                      setEditingCategory({ ...editingCategory, subcategories: next });
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-amber-200">
                        <label className="inline-flex items-center gap-2 font-bold text-[#101419] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editingCategory.isActive}
                            onChange={(e) => setEditingCategory({ ...editingCategory, isActive: e.target.checked })}
                          />
                          Visible on Storefront
                        </label>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingCategory(null)}
                            className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await authFetch(`/api/admin/categories/${editingCategory.id}`, {
                                method: 'PUT',
                                body: JSON.stringify(editingCategory),
                              });
                              if (res.ok) {
                                notify('Category updated.');
                                setEditingCategory(null);
                                loadDashboard();
                                onRefreshStorefront();
                              } else {
                                const err = await res.json();
                                notify(err.error || 'Failed to update category.');
                              }
                            }}
                            className="rounded-lg bg-[#FFC107] px-4 py-1.5 font-extrabold text-[#101419] cursor-pointer"
                          >
                            Save Category
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="divide-y divide-neutral-200">
                    {data.categories.map((c) => (
                      <div key={c.id} className="py-3 flex justify-between items-center gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-[#101419]">{c.name}</span>
                            {!c.isActive && (
                              <span className="rounded bg-neutral-200 px-1.5 py-0.5 text-[10px] font-bold text-neutral-700">
                                Hidden
                              </span>
                            )}
                          </div>
                          <div className="text-neutral-500">
                            {c.subcategories.length} subcategories · <span className="font-mono">{c.slug}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCategory(c);
                              setNewSubcatName('');
                            }}
                            className="rounded border border-neutral-300 bg-white px-2.5 py-1 font-bold text-[#101419] hover:border-[#FFC107] hover:bg-[#FFFBEB] cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await authFetch(`/api/admin/categories/${c.id}`, { method: 'DELETE' });
                              if (res.ok) {
                                notify('Category deleted.');
                                loadDashboard();
                                onRefreshStorefront();
                              } else {
                                const err = await res.json();
                                notify(err.error || 'Cannot delete category.');
                              }
                            }}
                            className="rounded border border-neutral-200 p-1.5 text-red-600 hover:bg-red-50 cursor-pointer"
                            title="Delete category"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {data && section === 'brands' && (
            <div className="space-y-6">
              <div>
                {/* Manage Brands */}
                <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-extrabold text-[#101419]">Manage Brands</h3>
                    <span className="text-[11px] text-neutral-500">{data.brands.length} brands</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={newBrandName}
                      onChange={(e) => setNewBrandName(e.target.value)}
                      placeholder="New Brand Name"
                      className="flex-1 min-w-[140px] rounded-lg border border-neutral-300 px-3 py-2"
                    />
                    <input
                      value={newBrandCountry}
                      onChange={(e) => setNewBrandCountry(e.target.value)}
                      placeholder="Country"
                      className="w-28 rounded-lg border border-neutral-300 px-3 py-2"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!newBrandName.trim()) return;
                        const res = await authFetch('/api/admin/brands', {
                          method: 'POST',
                          body: JSON.stringify({ name: newBrandName, country: newBrandCountry || 'India' }),
                        });
                        if (res.ok) {
                          setNewBrandName('');
                          notify('Brand added.');
                          loadDashboard();
                          onRefreshStorefront();
                        } else {
                          const err = await res.json();
                          notify(err.error || 'Could not add brand.');
                        }
                      }}
                      className="rounded-lg bg-[#FFC107] px-4 py-2 font-extrabold text-[#101419] cursor-pointer"
                    >
                      Add
                    </button>
                  </div>

                  {/* Brand Edit Card */}
                  {editingBrand && (
                    <div className="rounded-xl border-2 border-[#FFC107] bg-[#FFFBEB] p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-extrabold text-[#101419]">
                          Editing Brand: {editingBrand.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingBrand(null)}
                          className="text-xs font-bold text-neutral-600 hover:text-[#101419] cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="font-bold text-neutral-700">Brand Name</label>
                          <input
                            value={editingBrand.name}
                            onChange={(e) => setEditingBrand({ ...editingBrand, name: e.target.value })}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-neutral-700">URL Slug</label>
                          <input
                            value={editingBrand.slug}
                            onChange={(e) => setEditingBrand({ ...editingBrand, slug: e.target.value })}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 font-mono"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-neutral-700">Country</label>
                          <input
                            value={editingBrand.country}
                            onChange={(e) => setEditingBrand({ ...editingBrand, country: e.target.value })}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                          />
                        </div>
                        <div className="flex items-end gap-4 pb-2">
                          <label className="inline-flex items-center gap-1.5 font-bold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editingBrand.featured}
                              onChange={(e) => setEditingBrand({ ...editingBrand, featured: e.target.checked })}
                            />
                            Featured
                          </label>
                          <label className="inline-flex items-center gap-1.5 font-bold cursor-pointer">
                            <input
                              type="checkbox"
                              checked={editingBrand.isActive}
                              onChange={(e) => setEditingBrand({ ...editingBrand, isActive: e.target.checked })}
                            />
                            Active
                          </label>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="font-bold text-neutral-700">Description</label>
                          <textarea
                            rows={2}
                            value={editingBrand.description}
                            onChange={(e) => setEditingBrand({ ...editingBrand, description: e.target.value })}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2 pt-2 border-t border-amber-200">
                        <button
                          type="button"
                          onClick={() => setEditingBrand(null)}
                          className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-bold cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await authFetch(`/api/admin/brands/${editingBrand.id}`, {
                              method: 'PUT',
                              body: JSON.stringify(editingBrand),
                            });
                            if (res.ok) {
                              notify('Brand updated.');
                              setEditingBrand(null);
                              loadDashboard();
                              onRefreshStorefront();
                            } else {
                              const err = await res.json();
                              notify(err.error || 'Failed to update brand.');
                            }
                          }}
                          className="rounded-lg bg-[#FFC107] px-4 py-1.5 font-extrabold text-[#101419] cursor-pointer"
                        >
                          Save Brand
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="divide-y divide-neutral-200">
                    {brandError && (
                      <div className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-bold text-red-800">
                        {brandError}
                      </div>
                    )}
                    {data.brands.map((b) => {
                      const productCount = data.products.filter((p) => p.brandId === b.id).length;
                      const otherBrands = data.brands.filter((ob) => ob.id !== b.id);
                      const isConfirmingDelete = deletingBrandId === b.id;
                      return (
                        <div key={b.id} className="py-3 space-y-2.5">
                          <div className="flex justify-between items-center gap-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-[#101419]">{b.name}</span>
                                <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-bold text-neutral-600">
                                  {productCount} {productCount === 1 ? 'product' : 'products'}
                                </span>
                                {b.featured && (
                                  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-[#101419]">
                                    Featured
                                  </span>
                                )}
                                {!b.isActive && (
                                  <span className="rounded bg-neutral-200 px-1.5 py-0.5 text-[10px] font-bold text-neutral-700">
                                    Hidden
                                  </span>
                                )}
                              </div>
                              <div className="text-neutral-500">
                                {b.country} · <span className="font-mono">{b.slug}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingBrand(b);
                                  setDeletingBrandId(null);
                                  setBrandError('');
                                }}
                                className="rounded border border-neutral-300 bg-white px-2.5 py-1 font-bold text-[#101419] hover:border-[#FFC107] hover:bg-[#FFFBEB] cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  setBrandError('');
                                  if (productCount > 0) {
                                    if (otherBrands.length === 0) {
                                      const msg = 'Cannot delete the only brand while products exist.';
                                      setBrandError(msg);
                                      notify(msg);
                                      return;
                                    }
                                    setDeletingBrandId(b.id);
                                    setReassignBrandId(otherBrands[0].id);
                                    return;
                                  }
                                  const res = await authFetch(`/api/admin/brands/${b.id}`, { method: 'DELETE' });
                                  if (res.ok) {
                                    setDeletingBrandId(null);
                                    notify(`Deleted brand "${b.name}".`);
                                    loadDashboard();
                                    onRefreshStorefront();
                                  } else {
                                    const err = await res.json();
                                    const msg = err.error || 'Cannot delete brand.';
                                    setBrandError(msg);
                                    notify(msg);
                                  }
                                }}
                                className="rounded border border-neutral-200 p-1.5 text-red-600 hover:bg-red-50 cursor-pointer"
                                title="Delete brand"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {isConfirmingDelete && (
                            <div className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-2 text-[11px]">
                              <p className="font-bold text-red-900">
                                {b.name} has {productCount} {productCount === 1 ? 'product' : 'products'}. Choose another brand to move them to before deleting:
                              </p>
                              <div className="flex flex-wrap items-center gap-2">
                                <select
                                  value={reassignBrandId}
                                  onChange={(e) => setReassignBrandId(Number(e.target.value))}
                                  className="rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-semibold text-[#101419]"
                                >
                                  {otherBrands.map((ob) => (
                                    <option key={ob.id} value={ob.id}>
                                      {ob.name} ({ob.slug})
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setBrandError('');
                                    const res = await authFetch(`/api/admin/brands/${b.id}?reassignTo=${reassignBrandId}`, {
                                      method: 'DELETE',
                                    });
                                    const d = await res.json();
                                    if (res.ok) {
                                      setDeletingBrandId(null);
                                      notify(`Moved ${d.reassignedCount} product(s) to ${d.reassignedTo} & deleted "${b.name}".`);
                                      await loadDashboard();
                                      onRefreshStorefront();
                                    } else {
                                      const msg = d.error || 'Cannot delete brand.';
                                      setBrandError(msg);
                                      notify(msg);
                                    }
                                  }}
                                  className="rounded bg-red-600 px-3 py-1.5 font-bold text-white hover:bg-red-700 cursor-pointer"
                                >
                                  Move Products &amp; Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeletingBrandId(null);
                                    setBrandError('');
                                  }}
                                  className="rounded border border-neutral-300 bg-white px-2.5 py-1.5 font-bold text-neutral-700 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {data && section === 'orders' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-xl font-extrabold text-[#101419]">Orders, Dispatch & Logistics</h2>
                <select
                  value={orderStatusFilter}
                  onChange={(e) => {
                    setOrderStatusFilter(e.target.value);
                    setFocusOrderId(null);
                  }}
                  className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-bold"
                >
                  <option value="all">All Order Statuses ({data.orders.length})</option>
                  {['new', 'confirmed', 'packing', 'ready_to_dispatch', 'shipped', 'in_transit', 'delivered', 'cancelled', 'return_requested', 'returned'].map((st) => (
                    <option key={st} value={st}>{st.replace(/_/g, ' ').toUpperCase()}</option>
                  ))}
                </select>
              </div>

              {focusOrderId !== null && (
                <button
                  type="button"
                  onClick={() => setFocusOrderId(null)}
                  className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-bold cursor-pointer"
                >
                  Showing 1 searched order. Show all orders
                </button>
              )}

              {filteredOrders.map((ord) => (
                <div key={ord.id} className="rounded-xl border border-neutral-200 bg-white p-5 space-y-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-100 pb-3">
                    <div>
                      <div className="font-mono text-sm font-extrabold text-[#101419]">
                        {ord.orderNumber} · {ord.customerName}
                      </div>
                      <div className="text-neutral-500">
                        {ord.shippingAddress.city}, {ord.shippingAddress.pincode} · {ord.paymentMethod.toUpperCase()} ({ord.paymentStatus}) · AWB:{' '}
                        <span className="font-mono">{ord.awbNumber || 'Unassigned'}</span>
                      </div>
                      {['shipped', 'in_transit'].includes(ord.orderStatus) && courierNews(ord) && (
                        <div className="mt-0.5 text-[11px] font-semibold text-[#101419]">Delhivery: {courierNews(ord)}</div>
                      )}
                      {ord.paymentStatus === 'balance_pending' && (
                        <div className="mt-0.5 text-[11px] font-semibold text-amber-800">
                          Advance Paid: <span className="font-mono">{formatINR(ord.advancePaidInr ?? 0)}</span> · Balance before dispatch:{' '}
                          <span className="font-mono">{formatINR(ord.codBalanceInr ?? 0)}</span>
                        </div>
                      )}
                      {ord.paymentMethod === 'cod' && (ord.advancePaidInr ?? 0) > 0 && (
                        <div className="mt-0.5 text-[11px] font-semibold text-emerald-700">
                          10% Advance Paid: <span className="font-mono">{formatINR(ord.advancePaidInr!)}</span> · COD Balance Due:{' '}
                          <span className="font-mono">{formatINR(ord.codBalanceInr ?? 0)}</span>
                        </div>
                      )}
                    </div>
                    <div className="font-mono text-base font-extrabold">{formatINR(ord.totalInr)}</div>
                  </div>

                  <AdminOrderDetails order={ord} />

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Status of ${ord.orderNumber}`}
                      value={ord.orderStatus}
                      disabled={ord.orderStatus === 'cancelled' || Boolean(ord.creditNoteNumber)}
                      onChange={(e) => {
                        if (e.target.value === 'cancelled') {
                          setCancelReason('');
                          setCancelTarget(ord);
                        } else handleOrderUpdate(ord.id, { orderStatus: e.target.value });
                      }}
                      className="rounded-lg border border-neutral-300 bg-[#F5F6F8] px-3 py-1.5 font-bold"
                    >
                      {['new', 'confirmed', 'packing', 'ready_to_dispatch', 'shipped', 'in_transit', 'delivered', 'cancelled', 'return_requested', 'returned'].map((st) => (
                        <option key={st} value={st}>{st.replace(/_/g, ' ').toUpperCase()}</option>
                      ))}
                    </select>

                    {ord.orderStatus === 'cancelled' &&
                      !ord.creditNoteNumber &&
                      (ord.paymentStatus === 'refund_pending' || (ord.paymentStatus === 'failed' && !ord.razorpayOrderId)) && (
                        <button
                          type="button"
                          onClick={() => setReopenTarget(ord)}
                          className="rounded-lg border border-[#101419] px-3 py-1.5 font-bold text-[#101419] cursor-pointer"
                        >
                          Reopen Order
                        </button>
                      )}

                    {canPayBalance(ord) && (
                      <button
                        type="button"
                        onClick={() => handleOrderUpdate(ord.id, { paymentStatus: 'paid' })}
                        className="rounded-lg border border-emerald-600 px-3 py-1.5 font-bold text-emerald-700 cursor-pointer"
                      >
                        Balance Received by Bank / UPI
                      </button>
                    )}
                    {ord.paymentMethod === 'cod' && ord.paymentStatus === 'cod_pending' && (
                      <button
                        type="button"
                        onClick={() => handleOrderUpdate(ord.id, { paymentStatus: 'cod_settled' })}
                        className="rounded-lg border border-emerald-600 px-3 py-1.5 font-bold text-emerald-700 cursor-pointer"
                      >
                        Mark COD Settled
                      </button>
                    )}

                    {['confirmed', 'packing', 'ready_to_dispatch'].includes(ord.orderStatus) && (
                      <button
                        type="button"
                        onClick={() => openDispatch(ord)}
                        className="rounded-lg bg-[#FFC107] px-3 py-1.5 font-extrabold text-[#101419] cursor-pointer"
                      >
                        Dispatch
                      </button>
                    )}
                    <a
                      href={whatsappLink(ord)}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-emerald-600 px-3 py-1.5 font-bold text-emerald-700"
                    >
                      WhatsApp Update
                    </a>
                    <button type="button" onClick={() => onOpenDoc('invoice', ord)} className="rounded-lg border border-neutral-300 px-3 py-1.5 font-bold cursor-pointer">
                      GST Invoice
                    </button>
                    {creditNoteButton(ord)}
                    <button type="button" onClick={() => onOpenDoc('challan', ord)} className="rounded-lg border border-neutral-300 px-3 py-1.5 font-bold cursor-pointer">
                      Delivery Challan
                    </button>
                    <button type="button" onClick={() => onOpenDoc('packing_slip', ord)} className="rounded-lg border border-neutral-300 px-3 py-1.5 font-bold cursor-pointer">
                      Packing Slip
                    </button>
                    <button type="button" onClick={() => onOpenDoc('shipping_label', ord)} className="rounded-lg border border-neutral-300 px-3 py-1.5 font-bold cursor-pointer">
                      Shipping Label
                    </button>
                    {parseOrderMetaNotes(ord.notes).challanNumber && (
                      <span className="rounded bg-amber-50 border border-amber-200 px-2 py-1 font-mono text-[10px] font-bold text-[#101419]">
                        {parseOrderMetaNotes(ord.notes).challanNumber}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {data && section === 'manual_orders' && (() => {
            const q = moQuery.trim().toLowerCase();
            const searchMatches = q
              ? data.products
                  .filter(
                    (p) =>
                      p.isActive &&
                      (p.sku.toLowerCase().includes(q) ||
                        p.name.toLowerCase().includes(q) ||
                        p.modelNumber.toLowerCase().includes(q))
                  )
                  .slice(0, 8)
              : [];

            const meLabel = `${authStatus.email || 'Admin'} (me)`;
            const staffOptions = Array.from(
              new Set([
                meLabel,
                ...data.users
                  .filter((u) => u.role === 'admin' || u.role === 'manager' || u.role === 'staff')
                  .map((u) => (u.fullName ? `${u.fullName} · ${u.role}` : u.email)),
              ])
            );
            const activeSalesPerson = moSalesPerson || meLabel;

            const buildPayloadItems = () =>
              moLines.map((l) => {
                const parsedCustom = l.customPriceText.trim() ? Number(l.customPriceText.replace(/[₹,\s]/g, '')) : null;
                return {
                  productId: l.productId,
                  variantId: l.variantId,
                  qty: Math.max(1, Math.round(Number(l.qty) || 1)),
                  customUnitPriceInr: parsedCustom && Number.isFinite(parsedCustom) && parsedCustom > 0 ? parsedCustom : null,
                };
              });

            const addProductLine = (p: Product) => {
              const firstVarId = p.variants[0]?.id || '';
              setMoLines((prev) => {
                const idx = prev.findIndex((l) => l.productId === p.id && l.variantId === firstVarId);
                if (idx >= 0) {
                  return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l));
                }
                return [
                  ...prev,
                  {
                    key: `${p.id}-${firstVarId}-${Date.now()}`,
                    productId: p.id,
                    variantId: firstVarId,
                    qty: 1,
                    customPriceText: '',
                  },
                ];
              });
              setMoQuery('');
              setMoTotals(null);
              setMoError('');
            };

            const handleCalculateTotals = async () => {
              if (moLines.length === 0) {
                setMoError('Add at least one product first.');
                return;
              }
              setMoCalcBusy(true);
              setMoError('');
              try {
                const res = await authFetch('/api/admin/orders/manual/preview', {
                  method: 'POST',
                  body: JSON.stringify({
                    items: buildPayloadItems(),
                    couponCode: moCoupon.trim(),
                    pincode: moPincode.trim(),
                  }),
                });
                const d = await res.json();
                if (res.ok) {
                  setMoTotals(d);
                  notify(`Totals calculated: ${formatINR(d.totalInr)}`);
                } else {
                  setMoError(d.error || 'Could not calculate totals.');
                }
              } catch {
                setMoError('Unable to reach server to calculate totals.');
              } finally {
                setMoCalcBusy(false);
              }
            };

            const missingFields: string[] = [];
            if (moLines.length === 0) missingFields.push('at least 1 product (click from search list)');
            if (moCustomerName.trim().length < 2) missingFields.push('Customer name');
            if (moMobile.trim().length < 8) missingFields.push('Mobile number');
            if (moPurchaseType === 'b2b' && moCompanyName.trim().length < 2) missingFields.push('Company name');
            if (moAddr1.trim().length < 3) missingFields.push('Address');
            if (moCity.trim().length < 2) missingFields.push('City');
            if (moState.trim().length < 2) missingFields.push('State');
            if (!/^\d{6}$/.test(moPincode.trim())) missingFields.push('6-digit PIN code');
            if (!moConfirmed) missingFields.push('Confirmation checkbox');

            const canSubmit = missingFields.length === 0 && !moSubmitBusy;

            const handleCreateManualOrder = async () => {
              setMoError('');
              setMoSubmitBusy(true);
              try {
                const res = await authFetch('/api/admin/orders/manual', {
                  method: 'POST',
                  body: JSON.stringify({
                    items: buildPayloadItems(),
                    customerName: moCustomerName.trim(),
                    customerPhone: moMobile.trim(),
                    guestEmail: moEmail.trim(),
                    purchaseType: moPurchaseType,
                    companyName: moPurchaseType === 'b2b' ? moCompanyName.trim() : '',
                    gstin: moPurchaseType === 'b2b' ? moGstin.trim().toUpperCase() : '',
                    addressLine1: moAddr1.trim(),
                    addressLine2: moAddr2.trim(),
                    city: moCity.trim(),
                    state: moState,
                    pincode: moPincode.trim(),
                    channel: moChannel,
                    paymentOption: moPayment,
                    salesPerson: activeSalesPerson,
                    couponCode: moCoupon.trim(),
                    orderNote: moNote.trim(),
                    makeChallan: moMakeChallan,
                    transportMode: moTransport,
                    vehicleNumber: moVehicleNo.trim(),
                    transporterName: moTransporter.trim(),
                    lrNumber: moLrNo.trim(),
                    eWayBillNumber: moEwayBill.trim(),
                    challanNote: moChallanNote.trim(),
                  }),
                });
                const d = await res.json();
                if (res.ok) {
                  setMoCreated({ order: d.order, challanNumber: d.challanNumber || '' });
                  notify(
                    d.challanNumber
                      ? `Order ${d.order.orderNumber} & Challan ${d.challanNumber} created.`
                      : `Manual order ${d.order.orderNumber} created.`
                  );
                  // Reset form cleanly
                  setMoLines([]);
                  setMoCustomerName('');
                  setMoMobile('');
                  setMoEmail('');
                  setMoCompanyName('');
                  setMoGstin('');
                  setMoAddr1('');
                  setMoAddr2('');
                  setMoCity('');
                  setMoState('');
                  setMoPincode('');
                  setMoCoupon('');
                  setMoNote('');
                  setMoVehicleNo('');
                  setMoTransporter('');
                  setMoLrNo('');
                  setMoEwayBill('');
                  setMoChallanNote('');
                  setMoConfirmed(false);
                  setMoTotals(null);
                  await loadDashboard();
                  onRefreshStorefront();
                  if (d.challanNumber) {
                    onOpenDoc('challan', d.order);
                  }
                } else {
                  setMoError(d.error || 'Could not create manual order.');
                }
              } catch {
                setMoError('Unable to create manual order. Please try again.');
              } finally {
                setMoSubmitBusy(false);
              }
            };

            return (
              <div className="space-y-5">
                <div>
                  <h2 className="text-xl font-extrabold text-[#101419]">New manual order</h2>
                  <p className="text-xs text-neutral-600 mt-0.5">
                    For orders received by phone, WhatsApp, at the counter or through sales executives. Stock is reserved, the order follows the normal workflow, and a delivery challan can be made in the same step.
                  </p>
                </div>

                {moCreated && (
                  <div className="rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-start gap-2.5">
                      <CheckCircle2 className="h-5 w-5 text-emerald-700 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-extrabold text-emerald-900">
                          Order {moCreated.order.orderNumber} created
                          {moCreated.challanNumber ? ` · Challan ${moCreated.challanNumber}` : ''}
                        </div>
                        <div className="text-emerald-800">
                          {moCreated.order.customerName} · {formatINR(moCreated.order.totalInr)} · Stock reserved
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {moCreated.challanNumber && (
                        <button
                          type="button"
                          onClick={() => onOpenDoc('challan', moCreated.order)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#101419] px-3 py-1.5 font-bold text-[#FFC107] cursor-pointer"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          Print Challan
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenDoc('invoice', moCreated.order)}
                        className="rounded-lg border border-emerald-700 bg-white px-3 py-1.5 font-bold text-emerald-800 cursor-pointer"
                      >
                        GST Invoice
                      </button>
                      <button
                        type="button"
                        onClick={() => selectSection('orders')}
                        className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-bold text-[#101419] cursor-pointer"
                      >
                        View in Orders
                      </button>
                    </div>
                  </div>
                )}

                {moError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-bold text-red-800">
                    {moError}
                  </div>
                )}

                <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
                  {/* LEFT 8 COLS: Products + Customer & Delivery */}
                  <div className="xl:col-span-8 space-y-5">
                    {/* Products Card */}
                    <div className="rounded-xl border border-neutral-200 bg-white p-5 space-y-4 text-xs">
                      <h3 className="text-sm font-extrabold text-[#101419]">Products</h3>
                      <div className="relative">
                        <Search className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          value={moQuery}
                          onChange={(e) => setMoQuery(e.target.value)}
                          placeholder="Search by SKU, product name or model"
                          className="w-full rounded-lg border border-neutral-300 pl-9 pr-3 py-2.5 text-xs focus:outline-none focus:border-[#FFC107]"
                        />
                        {searchMatches.length > 0 && (
                          <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-xl border border-neutral-200 bg-white shadow-xl max-h-72 overflow-y-auto divide-y divide-neutral-100">
                            {searchMatches.map((p) => (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => addProductLine(p)}
                                className="w-full px-3 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#FFFBEB] cursor-pointer"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <img
                                    src={p.images[0] || '/assets/catalog/mixer-250l-1200w.jpg'}
                                    alt={p.name}
                                    className="h-9 w-9 rounded object-contain border border-neutral-200 bg-white shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-bold text-[#101419] truncate">{p.name}</div>
                                    <div className="font-mono text-[11px] text-neutral-500">
                                      {p.sku} · {p.modelNumber} · Stock: {p.stockAvailable}
                                    </div>
                                  </div>
                                </div>
                                <div className="font-mono font-extrabold text-[#101419] shrink-0">
                                  {priceLabel(p.sellingPriceInr)}
                                </div>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {moLines.length === 0 ? (
                        <div className="py-6 text-center text-neutral-500 font-medium">
                          No products added.
                        </div>
                      ) : (
                        <div className="overflow-x-auto border border-neutral-200 rounded-lg">
                          <table className="w-full text-left border-collapse">
                            <thead className="bg-[#F5F6F8] text-[11px] text-neutral-600">
                              <tr>
                                <th className="py-2 px-3">Product</th>
                                <th className="py-2 px-2 w-20 text-center">Qty</th>
                                <th className="py-2 px-2 w-36">Price (Incl. GST)</th>
                                <th className="py-2 px-3 text-right w-28">Line Total</th>
                                <th className="py-2 px-2 w-10"></th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-neutral-200">
                              {moLines.map((line) => {
                                const prod = data.products.find((p) => p.id === line.productId);
                                if (!prod) return null;
                                const variant = prod.variants.find((v) => v.id === line.variantId) || prod.variants[0];
                                const catPrice = unitPrice(prod, variant) ?? 0;
                                const customNum = line.customPriceText.trim()
                                  ? Number(line.customPriceText.replace(/[₹,\s]/g, ''))
                                  : NaN;
                                const effectiveUnit = Number.isFinite(customNum) && customNum > 0 ? Math.round(customNum) : catPrice;
                                return (
                                  <tr key={line.key} className="align-top">
                                    <td className="py-2.5 px-3">
                                      <div className="font-bold text-[#101419]">{prod.name}</div>
                                      <div className="font-mono text-[10px] text-neutral-500">
                                        {prod.sku} · Stock: {prod.stockAvailable} · GST {prod.gstRate}%
                                      </div>
                                      {prod.variants.length > 0 && (
                                        <select
                                          value={line.variantId}
                                          onChange={(e) => {
                                            setMoLines((prev) =>
                                              prev.map((l) => (l.key === line.key ? { ...l, variantId: e.target.value } : l))
                                            );
                                            setMoTotals(null);
                                          }}
                                          className="mt-1 rounded border border-neutral-300 bg-white px-2 py-1 text-[11px]"
                                        >
                                          {prod.variants.map((v) => (
                                            <option key={v.id} value={v.id}>
                                              {v.label} ({priceLabel(unitPrice(prod, v))}) · Stock: {v.stock}
                                            </option>
                                          ))}
                                        </select>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-2">
                                      <input
                                        type="number"
                                        min={1}
                                        max={Math.max(1, variant ? Math.min(variant.stock, prod.stockAvailable) : prod.stockAvailable)}
                                        value={line.qty}
                                        onChange={(e) => {
                                          const nextQty = Math.max(1, Number(e.target.value) || 1);
                                          setMoLines((prev) =>
                                            prev.map((l) => (l.key === line.key ? { ...l, qty: nextQty } : l))
                                          );
                                          setMoTotals(null);
                                        }}
                                        className="w-full rounded border border-neutral-300 px-2 py-1.5 text-center font-mono"
                                      />
                                    </td>
                                    <td className="py-2.5 px-2">
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        value={line.customPriceText}
                                        placeholder={catPrice > 0 ? String(catPrice) : 'Type price'}
                                        onChange={(e) => {
                                          setMoLines((prev) =>
                                            prev.map((l) => (l.key === line.key ? { ...l, customPriceText: e.target.value } : l))
                                          );
                                          setMoTotals(null);
                                        }}
                                        className="w-full rounded border border-neutral-300 px-2 py-1.5 font-mono"
                                      />
                                      {line.customPriceText.trim() && (
                                        <span className="text-[10px] font-semibold text-amber-700">Custom rate</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-3 text-right font-mono font-bold text-[#101419]">
                                      {formatINR(effectiveUnit * line.qty)}
                                    </td>
                                    <td className="py-2.5 px-2 text-center">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setMoLines((prev) => prev.filter((l) => l.key !== line.key));
                                          setMoTotals(null);
                                        }}
                                        className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                                        aria-label="Remove product"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}

                      <p className="text-[11px] text-neutral-500">
                        Leave the price box empty to use the catalogue price, or type the price agreed with the customer (including GST, per unit). Automatic offers are not applied on a custom price. GST and shipping are calculated by the server.
                      </p>
                    </div>

                    {/* Customer & Delivery Card */}
                    <div className="rounded-xl border border-neutral-200 bg-white p-5 space-y-4 text-xs">
                      <h3 className="text-sm font-extrabold text-[#101419]">Customer &amp; delivery</h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        <div>
                          <label className="font-bold text-[#101419]">
                            Customer name <span className="text-red-600">*</span>
                          </label>
                          <input
                            value={moCustomerName}
                            onChange={(e) => setMoCustomerName(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-[#101419]">
                            Mobile <span className="text-red-600">*</span>
                          </label>
                          <input
                            value={moMobile}
                            onChange={(e) => setMoMobile(e.target.value)}
                            placeholder="e.g. 9876543210"
                            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-[#101419]">Email (optional)</label>
                          <input
                            type="email"
                            value={moEmail}
                            onChange={(e) => setMoEmail(e.target.value)}
                            placeholder="Leave blank if the customer has none"
                            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-[#101419]">Purchase type</label>
                          <select
                            value={moPurchaseType}
                            onChange={(e) => setMoPurchaseType(e.target.value as 'b2c' | 'b2b')}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                          >
                            <option value="b2c">Individual (B2C)</option>
                            <option value="b2b">Business (B2B GST)</option>
                          </select>
                        </div>

                        {moPurchaseType === 'b2b' && (
                          <>
                            <div>
                              <label className="font-bold text-[#101419]">
                                Company / Legal name <span className="text-red-600">*</span>
                              </label>
                              <input
                                value={moCompanyName}
                                onChange={(e) => setMoCompanyName(e.target.value)}
                                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2"
                              />
                            </div>
                            <div>
                              <label className="font-bold text-[#101419]">GSTIN (15-digit)</label>
                              <input
                                value={moGstin}
                                onChange={(e) => setMoGstin(e.target.value.toUpperCase())}
                                maxLength={15}
                                placeholder="e.g. 09AABCU9603R1ZM"
                                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono uppercase"
                              />
                            </div>
                          </>
                        )}

                        <div className="sm:col-span-2">
                          <label className="font-bold text-[#101419]">
                            Address <span className="text-red-600">*</span>
                          </label>
                          <input
                            value={moAddr1}
                            onChange={(e) => setMoAddr1(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-[#101419]">Address line 2</label>
                          <input
                            value={moAddr2}
                            onChange={(e) => setMoAddr2(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-[#101419]">
                            City <span className="text-red-600">*</span>
                          </label>
                          <input
                            value={moCity}
                            onChange={(e) => setMoCity(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-[#101419]">
                            State <span className="text-red-600">*</span>
                          </label>
                          <select
                            value={moState}
                            onChange={(e) => setMoState(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                          >
                            <option value="">Select</option>
                            {INDIAN_STATES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="font-bold text-[#101419]">
                            PIN code <span className="text-red-600">*</span>
                          </label>
                          <input
                            value={moPincode}
                            onChange={(e) => {
                              setMoPincode(e.target.value.replace(/\D/g, '').slice(0, 6));
                              setMoTotals(null);
                            }}
                            inputMode="numeric"
                            maxLength={6}
                            placeholder="6-digit PIN"
                            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* RIGHT 4 COLS: Order details & Delivery Challan */}
                  <div className="xl:col-span-4 rounded-xl border border-neutral-200 bg-white p-5 space-y-3.5 text-xs">
                    <h3 className="text-sm font-extrabold text-[#101419]">Order details</h3>

                    <div>
                      <label className="font-bold text-[#101419]">Channel</label>
                      <select
                        value={moChannel}
                        onChange={(e) => setMoChannel(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      >
                        <option value="Phone">Phone</option>
                        <option value="WhatsApp">WhatsApp</option>
                        <option value="Counter / Walk-in">Counter / Walk-in</option>
                        <option value="Sales Executive">Sales Executive</option>
                        <option value="Email">Email</option>
                        <option value="IndiaMART / Justdial">IndiaMART / Justdial</option>
                        <option value="Amazon / Direct">Amazon / Direct</option>
                      </select>
                    </div>

                    <div>
                      <label className="font-bold text-[#101419]">Payment</label>
                      <select
                        value={moPayment}
                        onChange={(e) => setMoPayment(e.target.value as typeof moPayment)}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      >
                        <option value="cod">Cash on delivery</option>
                        <option value="paid_cash">Paid — Cash</option>
                        <option value="paid_upi">Paid — UPI / Bank Transfer</option>
                        <option value="paid_card">Paid — Card</option>
                        <option value="cod_advance_paid">10% COD Advance Received</option>
                        <option value="credit_pending">Credit / Payment Pending</option>
                      </select>
                    </div>

                    <div>
                      <label className="font-bold text-[#101419]">
                        Sales person <span className="text-red-600">*</span>
                      </label>
                      <select
                        value={activeSalesPerson}
                        onChange={(e) => setMoSalesPerson(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2"
                      >
                        {staffOptions.map((sp) => (
                          <option key={sp} value={sp}>
                            {sp}
                          </option>
                        ))}
                      </select>
                      <p className="text-[10px] text-neutral-500 mt-1">
                        Who made this sale: printed on the challan and counted on the staff sales board.
                      </p>
                    </div>

                    <div>
                      <label className="font-bold text-[#101419]">Coupon code</label>
                      <input
                        value={moCoupon}
                        onChange={(e) => {
                          setMoCoupon(e.target.value.toUpperCase());
                          setMoTotals(null);
                        }}
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono uppercase"
                      />
                    </div>

                    <div>
                      <label className="font-bold text-[#101419]">Note for order</label>
                      <textarea
                        rows={3}
                        value={moNote}
                        onChange={(e) => setMoNote(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleCalculateTotals}
                      disabled={moCalcBusy || moLines.length === 0}
                      className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2.5 font-bold text-[#101419] hover:bg-neutral-50 disabled:opacity-50 cursor-pointer"
                    >
                      {moCalcBusy ? 'Calculating…' : 'Calculate totals'}
                    </button>

                    {moTotals && (
                      <div className="rounded-lg border border-amber-200 bg-[#FFFBEB] p-3 space-y-1 font-mono text-[11px]">
                        <div className="flex justify-between">
                          <span className="text-neutral-600">Taxable Subtotal</span>
                          <span>{formatINR(moTotals.subtotalInr)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-neutral-600">GST</span>
                          <span>{formatINR(moTotals.gstTotalInr)}</span>
                        </div>
                        {moTotals.discountInr > 0 && (
                          <div className="flex justify-between text-emerald-700">
                            <span>Discount ({moTotals.appliedCoupon})</span>
                            <span>-{formatINR(moTotals.discountInr)}</span>
                          </div>
                        )}
                        <div className="flex justify-between">
                          <span className="text-neutral-600">Shipping</span>
                          <span>{moTotals.shippingInr === 0 ? 'FREE' : formatINR(moTotals.shippingInr)}</span>
                        </div>
                        <div className="flex justify-between border-t border-amber-300 pt-1.5 text-sm font-extrabold text-[#101419]">
                          <span>Grand Total</span>
                          <span>{formatINR(moTotals.totalInr)}</span>
                        </div>
                      </div>
                    )}

                    {/* Delivery Challan Box */}
                    <div className="rounded-xl border border-neutral-200 bg-[#F9FAFB] p-3.5 space-y-3">
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={moMakeChallan}
                          onChange={(e) => setMoMakeChallan(e.target.checked)}
                          className="mt-0.5 h-4 w-4 accent-[#DC2626]"
                        />
                        <span>
                          <span className="block font-extrabold text-[#101419]">Make a delivery challan</span>
                          <span className="block text-[10px] text-neutral-500 mt-0.5">
                            Numbered DC/..., with customer, products, prices, GST and sales person filled in. Transport details can be added now or later on the order.
                          </span>
                        </span>
                      </label>

                      {moMakeChallan && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="font-bold text-[#101419]">Transport</label>
                            <select
                              value={moTransport}
                              onChange={(e) => setMoTransport(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5"
                            >
                              <option value="Not decided yet">Not decided yet</option>
                              <option value="Own Vehicle">Own Vehicle</option>
                              <option value="Transporter / Freight">Transporter / Freight</option>
                              <option value="Courier">Courier</option>
                              <option value="Customer Pickup">Customer Pickup</option>
                            </select>
                          </div>
                          <div>
                            <label className="font-bold text-[#101419]">Vehicle number</label>
                            <input
                              value={moVehicleNo}
                              onChange={(e) => setMoVehicleNo(e.target.value.toUpperCase())}
                              placeholder="HR 26 AB 1234"
                              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 font-mono uppercase"
                            />
                          </div>
                          <div>
                            <label className="font-bold text-[#101419]">Transporter / courier</label>
                            <input
                              value={moTransporter}
                              onChange={(e) => setMoTransporter(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5"
                            />
                          </div>
                          <div>
                            <label className="font-bold text-[#101419]">LR / docket number</label>
                            <input
                              value={moLrNo}
                              onChange={(e) => setMoLrNo(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 font-mono"
                            />
                          </div>
                          <div>
                            <label className="font-bold text-[#101419]">E-way bill number</label>
                            <input
                              value={moEwayBill}
                              onChange={(e) => setMoEwayBill(e.target.value.replace(/\D/g, '').slice(0, 12))}
                              inputMode="numeric"
                              maxLength={12}
                              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 font-mono"
                            />
                            <span className="text-[10px] text-neutral-500">12 digits, if one was made.</span>
                          </div>
                          <div>
                            <label className="font-bold text-[#101419]">Challan note</label>
                            <input
                              value={moChallanNote}
                              onChange={(e) => setMoChallanNote(e.target.value)}
                              placeholder="Printed on the challan"
                              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <label className="flex items-start gap-2 cursor-pointer text-[11px] text-[#101419]">
                      <input
                        type="checkbox"
                        checked={moConfirmed}
                        onChange={(e) => setMoConfirmed(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[#DC2626]"
                      />
                      <span>
                        I confirmed the order, price and delivery details with the customer, who accepted the terms &amp; conditions.
                      </span>
                    </label>

                    {missingFields.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                        <span className="font-bold">Still required:</span> {missingFields.join(', ')}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={!canSubmit}
                      onClick={handleCreateManualOrder}
                      className={`w-full rounded-lg px-4 py-3 text-xs font-extrabold transition cursor-pointer disabled:cursor-not-allowed ${
                        canSubmit
                          ? 'bg-[#FFC107] text-[#101419] hover:bg-[#E5AC00]'
                          : 'bg-neutral-400 text-white'
                      }`}
                    >
                      {moSubmitBusy
                        ? 'Creating order…'
                        : moMakeChallan
                          ? 'Create order and challan'
                          : 'Create manual order'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {data && section === 'inventory' && (
            <div className="space-y-6">
              <form onSubmit={handleStockAdjustment} className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4 text-xs">
                <h2 className="text-base font-extrabold text-[#101419]">Warehouse Stock Adjustment</h2>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                  <select value={adjProdId} onChange={(e) => {
                      setAdjProdId(Number(e.target.value));
                      setAdjVariantId('');
                    }} className="sm:col-span-2 rounded-lg border border-neutral-300 px-3 py-2">
                    {data.products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                  </select>
                  <select value={adjField} onChange={(e) => setAdjField(e.target.value as typeof adjField)} className="rounded-lg border border-neutral-300 px-3 py-2">
                    <option value="available">Available Stock</option>
                    <option value="incoming">Incoming Stock</option>
                    <option value="damaged">Damaged Stock</option>
                  </select>
                  {adjField === 'available' && adjVariants.length > 0 && (
                    <select
                      required
                      aria-label="Size or model"
                      value={adjVariantId}
                      onChange={(e) => setAdjVariantId(e.target.value)}
                      className="sm:col-span-3 rounded-lg border border-neutral-300 px-3 py-2"
                    >
                      <option value="">Choose size / model</option>
                      {adjVariants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label} (Stock: {v.stock})
                        </option>
                      ))}
                    </select>
                  )}
                  <input type="number" value={adjDelta} onChange={(e) => setAdjDelta(Number(e.target.value))} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                  <input value={adjWarehouse} onChange={(e) => setAdjWarehouse(e.target.value)} className="rounded-lg border border-neutral-300 px-3 py-2" />
                </div>
                <div className="flex gap-3">
                  <input value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="Adjustment reason" className="flex-1 rounded-lg border border-neutral-300 px-3 py-2" />
                  <button type="submit" className="rounded-lg bg-[#FFC107] px-5 py-2 font-extrabold text-[#101419] cursor-pointer">
                    Apply Stock Change
                  </button>
                </div>
              </form>

              <div className="rounded-xl border border-neutral-200 bg-white overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-[#F5F6F8] border-b border-neutral-200">
                      <th className="p-3 text-left">SKU & Warehouse</th>
                      <th className="p-3 text-right">Available</th>
                      <th className="p-3 text-right">Reserved</th>
                      <th className="p-3 text-right">Incoming</th>
                      <th className="p-3 text-right">Damaged</th>
                      <th className="p-3 text-left">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200 font-mono">
                    {data.products.map((p) => (
                      <tr key={p.id}>
                        <td className="p-3 font-sans">
                          <div className="font-bold">{p.sku} · {p.name}</div>
                          <div className="text-neutral-500">{p.warehouseLocation}</div>
                        </td>
                        <td className="p-3 text-right font-bold">{p.stockAvailable}</td>
                        <td className="p-3 text-right">{p.stockReserved}</td>
                        <td className="p-3 text-right">{p.stockIncoming}</td>
                        <td className="p-3 text-right">{p.stockDamaged}</td>
                        <td className="p-3 font-sans">
                          {p.stockAvailable <= p.lowStockThreshold ? (
                            <span className="inline-flex items-center gap-1 font-bold text-[#FF8500]">
                              <AlertTriangle className="h-3.5 w-3.5" /> Low Stock
                            </span>
                          ) : (
                            <span className="font-semibold text-emerald-700">Healthy</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {data && section === 'quotations' && (
            <div className="space-y-4">
              <h2 className="text-xl font-extrabold text-[#101419]">B2B Quotations & RFQ Pipeline</h2>
              {data.quotations.map((q) => (
                <div key={q.id} className="rounded-xl border border-neutral-200 bg-white p-5 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-mono text-sm font-extrabold text-[#101419]">
                        {q.quoteNumber} · {q.companyName || q.customerName}
                        {q.requestType === 'callback' && (
                          <span className="ml-2 rounded bg-[#FFC107] px-2 py-0.5 font-sans text-[11px]">Callback</span>
                        )}
                      </div>
                      <div className="text-neutral-600">
                        {q.customerName} ·{' '}
                        <a href={`tel:${q.phone}`} className="font-mono font-bold underline underline-offset-2">{q.phone}</a>
                        {q.deliveryLocation && ` · ${q.deliveryLocation}`}
                      </div>
                      <div className="mt-1 text-neutral-700">{q.productRequirements} (Qty: {q.requestedQuantity})</div>
                      {q.attribution?.source && <div className="mt-1 text-neutral-600">Came from: {attributionLabel(q.attribution)}</div>}
                    </div>
                    <div className="text-right">
                      <div className="font-mono text-base font-extrabold">{formatINR(q.totalInr)}</div>
                      <div className="font-bold uppercase text-[#FF8500]">{q.status}</div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-neutral-100">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingQuote(q);
                        setQuoteUnitPrice(q.lineItems[0]?.unitPriceInr || 25000);
                      }}
                      className="rounded-lg bg-[#101419] px-3 py-1.5 font-bold text-[#FFC107] cursor-pointer"
                    >
                      Set Price & Send Quote
                    </button>
                    <button type="button" onClick={() => onOpenDoc('quotation', undefined, q)} className="rounded-lg border border-neutral-300 px-3 py-1.5 font-bold cursor-pointer">
                      Print / PDF Quotation
                    </button>
                    {q.poAttachmentName && (
                      <button type="button" onClick={() => handleDownloadAttachment(q)} className="rounded-lg border border-neutral-300 px-3 py-1.5 font-bold cursor-pointer">
                        Download PO: {q.poAttachmentName}
                      </button>
                    )}
                    {!q.convertedOrderId && (
                      <button
                        type="button"
                        onClick={() => {
                          setConvertAddr({ line1: '', city: '', state: '', pincode: q.deliveryLocation.match(/\b[1-9]\d{5}\b/)?.[0] || '' });
                          setConvertQuote(q);
                        }}
                        className="rounded-lg bg-[#FFC107] px-3 py-1.5 font-extrabold text-[#101419] cursor-pointer"
                      >
                        Convert to Order
                      </button>
                    )}
                  </div>
                </div>
              ))}

              {editingQuote && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
                  <div className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 text-xs">
                    <h3 className="text-base font-extrabold">Price Quotation {editingQuote.quoteNumber}</h3>
                    <div>
                      <label className="font-bold text-neutral-700">Unit Rate (INR, Incl. GST)</label>
                      <input type="number" value={quoteUnitPrice} onChange={(e) => setQuoteUnitPrice(Number(e.target.value))} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono text-sm" />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setEditingQuote(null)} className="rounded-lg border border-neutral-300 px-4 py-2 font-bold cursor-pointer">Cancel</button>
                      <button
                        type="button"
                        onClick={async () => {
                          const lineItems = [{ sku: 'B2B-RFQ', name: editingQuote.productRequirements.slice(0, 80), qty: editingQuote.requestedQuantity, unitPriceInr: quoteUnitPrice, gstRate: 18 }];
                          await authFetch(`/api/admin/quotations/${editingQuote.id}`, {
                            method: 'PUT',
                            body: JSON.stringify({ lineItems, status: 'sent' }),
                          });
                          setEditingQuote(null);
                          notify('Quotation priced & marked sent.');
                          loadDashboard();
                        }}
                        className="rounded-lg bg-[#FFC107] px-4 py-2 font-extrabold text-[#101419] cursor-pointer"
                      >
                        Save & Mark Sent
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {data && section === 'marketing' && (
            <div className="space-y-6">
              {/* Coupons */}
              <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4 text-xs">
                <h3 className="text-base font-extrabold text-[#101419]">Coupons & Discounts</h3>
                <div className="flex flex-wrap gap-2">
                  <input value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} placeholder="CODE (e.g. SITE15)" className="rounded-lg border border-neutral-300 px-3 py-2 font-mono uppercase" />
                  <select value={couponType} onChange={(e) => setCouponType(e.target.value as 'percent' | 'flat')} className="rounded-lg border border-neutral-300 px-3 py-2">
                    <option value="percent">% Off</option>
                    <option value="flat">Flat INR Off</option>
                  </select>
                  <input type="number" value={couponDiscount} onChange={(e) => setCouponDiscount(Number(e.target.value))} className="w-24 rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                  <label className="flex items-center gap-2 font-semibold text-neutral-700">
                    Valid until
                    <input type="date" value={couponExpiry} onChange={(e) => setCouponExpiry(e.target.value)} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                  </label>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!couponCode) return;
                      await authFetch('/api/admin/coupons', { method: 'POST', body: JSON.stringify({ code: couponCode, discountType: couponType, discountValue: couponDiscount, expiresAt: couponExpiry }) });
                      setCouponCode('');
                      notify('Coupon created.');
                      loadDashboard();
                    }}
                    className="rounded-lg bg-[#FFC107] px-4 py-2 font-extrabold text-[#101419] cursor-pointer"
                  >
                    Create Coupon
                  </button>
                </div>
                <div className="divide-y divide-neutral-200">
                  {data.coupons.map((c) => (
                    <div key={c.id} className="py-2.5 flex justify-between items-center">
                      <div>
                        <span className="font-mono font-bold text-[#101419]">{c.code}</span> · {c.discountValue}{c.discountType === 'percent' ? '%' : ' INR'} · Used {c.usedCount}/{c.usageLimit} · Valid until {c.expiresAt}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await authFetch(`/api/admin/coupons/${c.id}`, { method: 'PUT', body: JSON.stringify({ isActive: !c.isActive }) });
                          loadDashboard();
                        }}
                        className="font-bold text-[#FF8500] cursor-pointer"
                      >
                        {c.isActive ? 'Disable' : 'Enable'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Banners */}
              <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4 text-xs">
                <h3 className="text-base font-extrabold text-[#101419]">Homepage Banners</h3>
                {data.banners.map((b) => (
                  <div key={b.id} className="border border-neutral-200 rounded-lg p-3 space-y-2">
                    <div className="font-mono font-bold text-neutral-500">Slot: {b.slot}</div>
                    <input
                      defaultValue={b.title}
                      onBlur={async (e) => {
                        if (e.target.value !== b.title) {
                          await authFetch(`/api/admin/banners/${b.id}`, { method: 'PUT', body: JSON.stringify({ title: e.target.value }) });
                          notify('Banner title saved.');
                          onRefreshStorefront();
                        }
                      }}
                      className="w-full rounded border border-neutral-300 px-3 py-1.5 font-bold"
                    />
                  </div>
                ))}
              </div>

              <AdminPagesPanel
                pages={data.cmsPages}
                settings={data.settings}
                notify={notify}
                onSaved={async () => {
                  await loadDashboard();
                  onRefreshStorefront();
                }}
              />
            </div>
          )}

          {data && section === 'seo' && (() => {
            const activeProducts = data.products.filter((p) => p.isActive);
            const missingTitle = activeProducts.filter((p) => !(p.seoTitle || '').trim() || (p.seoTitle || '').trim().length < 25);
            const missingDesc = activeProducts.filter((p) => !(p.seoDescription || '').trim() || (p.seoDescription || '').trim().length < 80);
            const missingImg = activeProducts.filter((p) => !p.images || p.images.length === 0);
            const cmsMissingMeta = data.cmsPages.filter((pg) => !(pg.metaTitle || '').trim() || !(pg.metaDescription || '').trim());
            const totalChecks = Math.max(1, activeProducts.length * 3 + data.cmsPages.length);
            const passedChecks =
              (activeProducts.length - missingTitle.length) +
              (activeProducts.length - missingDesc.length) +
              (activeProducts.length - missingImg.length) +
              (data.cmsPages.length - cmsMissingMeta.length);
            const healthScore = Math.round((passedChecks / totalChecks) * 100);

            const handleRunAutofill = async () => {
              setSeoAutofillBusy(true);
              setSeoAutofillResult(null);
              try {
                const res = await authFetch('/api/admin/seo/autofill', { method: 'POST' });
                const body = (await res.json().catch(() => ({}))) as {
                  updatedProducts?: number;
                  updatedCms?: number;
                  error?: string;
                };
                if (res.ok) {
                  setSeoAutofillResult({
                    updatedProducts: body.updatedProducts || 0,
                    updatedCms: body.updatedCms || 0,
                  });
                  notify(`Auto-filled SEO for ${body.updatedProducts || 0} products & ${body.updatedCms || 0} CMS pages.`);
                  await loadDashboard();
                  onRefreshStorefront();
                } else {
                  notify(body.error || 'Auto-fill SEO failed.');
                }
              } catch {
                notify('Auto-fill SEO request failed.');
              } finally {
                setSeoAutofillBusy(false);
              }
            };

            return (
              <div className="space-y-6 text-xs">
                {/* Header & Auto-fill Action */}
                <div className="rounded-xl border border-neutral-200 bg-white p-6 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-extrabold text-[#101419] flex items-center gap-2">
                      <Globe className="h-5 w-5 text-[#FFC107]" />
                      SEO &amp; Search Indexing Center
                    </h2>
                    <p className="text-neutral-500 mt-1">
                      Monitor catalog meta completeness, configure Google Search Console verification, and manage sitemaps &amp; feeds.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={seoAutofillBusy}
                    onClick={handleRunAutofill}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#FFC107] px-4 py-2.5 text-xs font-extrabold text-[#101419] hover:bg-[#E5AC00] disabled:opacity-60 cursor-pointer"
                  >
                    <Sparkles className="h-4 w-4" />
                    {seoAutofillBusy ? 'Auto-Filling SEO...' : 'Auto-Fill Missing SEO'}
                  </button>
                </div>

                {seoAutofillResult && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-800 font-semibold flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>
                      Updated {seoAutofillResult.updatedProducts} product(s) and {seoAutofillResult.updatedCms} CMS page(s) with optimized SEO titles and meta descriptions.
                    </span>
                  </div>
                )}

                {/* Audit KPI Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                  <div className="rounded-xl border border-neutral-200 bg-white p-4">
                    <div className="text-[11px] font-bold text-neutral-500 uppercase">SEO Health Score</div>
                    <div className={`mt-1 text-2xl font-extrabold ${healthScore >= 85 ? 'text-emerald-600' : healthScore >= 60 ? 'text-amber-600' : 'text-red-600'}`}>
                      {healthScore}%
                    </div>
                    <div className="mt-2 h-1.5 w-full rounded-full bg-neutral-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${healthScore >= 85 ? 'bg-emerald-500' : healthScore >= 60 ? 'bg-amber-500' : 'bg-red-500'}`}
                        style={{ width: `${healthScore}%` }}
                      />
                    </div>
                  </div>
                  <div className="rounded-xl border border-neutral-200 bg-white p-4">
                    <div className="text-[11px] font-bold text-neutral-500 uppercase">Missing / Short Title</div>
                    <div className={`mt-1 text-2xl font-extrabold ${missingTitle.length === 0 ? 'text-emerald-600' : 'text-amber-600'}`}>
                      {missingTitle.length}
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-1">of {activeProducts.length} active SKUs</div>
                  </div>
                  <div className="rounded-xl border border-neutral-200 bg-white p-4">
                    <div className="text-[11px] font-bold text-neutral-500 uppercase">Missing / Short Desc</div>
                    <div className={`mt-1 text-2xl font-extrabold ${missingDesc.length === 0 ? 'text-emerald-600' : 'text-amber-600'}`}>
                      {missingDesc.length}
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-1">of {activeProducts.length} active SKUs</div>
                  </div>
                  <div className="rounded-xl border border-neutral-200 bg-white p-4">
                    <div className="text-[11px] font-bold text-neutral-500 uppercase">Missing Images</div>
                    <div className={`mt-1 text-2xl font-extrabold ${missingImg.length === 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                      {missingImg.length}
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-1">Needed for Rich Results</div>
                  </div>
                  <div className="rounded-xl border border-neutral-200 bg-white p-4">
                    <div className="text-[11px] font-bold text-neutral-500 uppercase">CMS Missing Meta</div>
                    <div className={`mt-1 text-2xl font-extrabold ${cmsMissingMeta.length === 0 ? 'text-emerald-600' : 'text-amber-600'}`}>
                      {cmsMissingMeta.length}
                    </div>
                    <div className="text-[11px] text-neutral-500 mt-1">of {data.cmsPages.length} info pages</div>
                  </div>
                </div>

                {/* Site-wide SEO Defaults & Search Console Verification */}
                {settingsDraft && (
                  <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
                    <h3 className="text-base font-extrabold text-[#101419]">Site-Wide SEO Defaults &amp; Google Verification</h3>
                    <div className="grid grid-cols-1 gap-4">
                      <div>
                        <div className="flex items-center justify-between">
                          <label className="font-bold text-neutral-700">Default Homepage SEO Title</label>
                          <span className="text-[10px] text-neutral-500">
                            {(settingsDraft.defaultSeoTitle || '').trim().length}/60 chars
                          </span>
                        </div>
                        <input
                          value={settingsDraft.defaultSeoTitle || ''}
                          maxLength={120}
                          onChange={(e) => setSettingsDraft({ ...settingsDraft, defaultSeoTitle: e.target.value })}
                          placeholder="IND First Choice – Industrial Machinery & Rigging India"
                          className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between">
                          <label className="font-bold text-neutral-700">Default Homepage Meta Description</label>
                          <span className="text-[10px] text-neutral-500">
                            {(settingsDraft.defaultSeoDescription || '').trim().length}/160 chars
                          </span>
                        </div>
                        <textarea
                          rows={2}
                          maxLength={260}
                          value={settingsDraft.defaultSeoDescription || ''}
                          onChange={(e) => setSettingsDraft({ ...settingsDraft, defaultSeoDescription: e.target.value })}
                          placeholder="Shop industrial machinery, hydraulic pallet trucks, chain hoists, and rigging equipment across India with GST invoice and wholesale pricing."
                          className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="font-bold text-neutral-700">Global SEO Keywords (comma-separated)</label>
                          <input
                            value={settingsDraft.seoKeywords || ''}
                            onChange={(e) => setSettingsDraft({ ...settingsDraft, seoKeywords: e.target.value })}
                            placeholder="industrial machinery India, hydraulic pallet truck, chain hoist, wire rope"
                            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2"
                          />
                        </div>
                        <div>
                          <label className="font-bold text-neutral-700">Google Search Console Verification Code</label>
                          <input
                            value={settingsDraft.googleSiteVerification || ''}
                            onChange={(e) => setSettingsDraft({ ...settingsDraft, googleSiteVerification: e.target.value })}
                            placeholder="Paste token or full <meta name='google-site-verification' ...> tag"
                            className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono"
                          />
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await authFetch('/api/admin/settings', {
                          method: 'PUT',
                          body: JSON.stringify(settingsDraft),
                        });
                        if (res.ok) {
                          const updated = (await res.json().catch(() => ({}))) as { settings?: SiteSettings };
                          if (updated.settings) setSettingsDraft(updated.settings);
                          notify('SEO settings saved.');
                          await loadDashboard();
                          onRefreshStorefront();
                        } else {
                          const err = (await res.json().catch(() => ({}))) as { error?: string };
                          notify(err.error || 'Unable to save SEO settings.');
                        }
                      }}
                      className="rounded-lg bg-[#FFC107] px-5 py-2.5 font-extrabold text-[#101419] hover:bg-[#E5AC00] cursor-pointer"
                    >
                      Save SEO Settings
                    </button>
                  </div>
                )}

                {/* Quick Indexing Links */}
                <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
                  <h3 className="text-base font-extrabold text-[#101419]">Live Sitemaps, Robots &amp; Merchant Feed</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <a
                      href="/sitemap.xml"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between rounded-lg border border-neutral-200 bg-[#F5F6F8] p-4 hover:border-[#FFC107] transition-colors"
                    >
                      <div>
                        <div className="font-extrabold text-[#101419]">XML Sitemap</div>
                        <div className="text-[11px] text-neutral-500 font-mono">/sitemap.xml</div>
                      </div>
                      <ExternalLink className="h-4 w-4 text-neutral-500" />
                    </a>
                    <a
                      href="/robots.txt"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between rounded-lg border border-neutral-200 bg-[#F5F6F8] p-4 hover:border-[#FFC107] transition-colors"
                    >
                      <div>
                        <div className="font-extrabold text-[#101419]">Robots.txt</div>
                        <div className="text-[11px] text-neutral-500 font-mono">/robots.txt</div>
                      </div>
                      <ExternalLink className="h-4 w-4 text-neutral-500" />
                    </a>
                    <a
                      href="/api/feeds/google-merchant.xml"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between rounded-lg border border-neutral-200 bg-[#F5F6F8] p-4 hover:border-[#FFC107] transition-colors"
                    >
                      <div>
                        <div className="font-extrabold text-[#101419]">Google Merchant Feed</div>
                        <div className="text-[11px] text-neutral-500 font-mono">/api/feeds/google-merchant.xml</div>
                      </div>
                      <ExternalLink className="h-4 w-4 text-neutral-500" />
                    </a>
                  </div>
                </div>

                {/* Products needing SEO attention */}
                {(missingTitle.length > 0 || missingDesc.length > 0) && (
                  <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-3">
                    <h3 className="text-base font-extrabold text-[#101419]">
                      Products Needing SEO Attention ({Math.max(missingTitle.length, missingDesc.length)}+)
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-neutral-200 text-neutral-500">
                            <th className="py-2 pr-3">SKU</th>
                            <th className="py-2 pr-3">Product</th>
                            <th className="py-2 pr-3">Title</th>
                            <th className="py-2 pr-3">Description</th>
                            <th className="py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-100">
                          {activeProducts
                            .filter((p) => !(p.seoTitle || '').trim() || (p.seoTitle || '').trim().length < 25 || !(p.seoDescription || '').trim() || (p.seoDescription || '').trim().length < 80)
                            .slice(0, 15)
                            .map((p) => {
                              const tLen = (p.seoTitle || '').trim().length;
                              const dLen = (p.seoDescription || '').trim().length;
                              return (
                                <tr key={p.id}>
                                  <td className="py-2 pr-3 font-mono font-bold">{p.sku}</td>
                                  <td className="py-2 pr-3 max-w-[260px] truncate">{p.name}</td>
                                  <td className="py-2 pr-3">
                                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${tLen >= 25 ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>
                                      {tLen} chars
                                    </span>
                                  </td>
                                  <td className="py-2 pr-3">
                                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${dLen >= 80 ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>
                                      {dLen} chars
                                    </span>
                                  </td>
                                  <td className="py-2 text-right">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingProduct(p);
                                        selectSection('products', 'daily');
                                      }}
                                      className="rounded border border-neutral-300 px-2.5 py-1 font-bold hover:bg-neutral-50 cursor-pointer"
                                    >
                                      Edit SEO
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {data && section === 'customers' && (() => {
            const q = userSearch.trim().toLowerCase();
            const filteredUsers = data.users.filter((u) => {
              if (userRoleFilter !== 'all' && u.role !== userRoleFilter) return false;
              if (!q) return true;
              return (
                (u.fullName || '').toLowerCase().includes(q) ||
                (u.email || '').toLowerCase().includes(q) ||
                (u.phone || '').toLowerCase().includes(q) ||
                (u.companyName || '').toLowerCase().includes(q) ||
                (u.gstin || '').toLowerCase().includes(q)
              );
            });

            const toggleNewUserPerm = (perm: string) => {
              setNewUserForm((prev) => ({
                ...prev,
                permissions: prev.permissions.includes(perm)
                  ? prev.permissions.filter((p) => p !== perm)
                  : [...prev.permissions, perm],
              }));
            };

            const handleCreateUser = async (e: React.FormEvent) => {
              e.preventDefault();
              setUserFormError('');
              if (!newUserForm.fullName.trim()) {
                setUserFormError('Please enter full name.');
                return;
              }
              if (!newUserForm.email.trim() && !newUserForm.phone.trim()) {
                setUserFormError('Please enter Email ID or 10-digit Mobile Number.');
                return;
              }
              setCreatingUser(true);
              try {
                const res = await authFetch('/api/admin/users', {
                  method: 'POST',
                  body: JSON.stringify({
                    ...newUserForm,
                    permissions: newUserForm.role === 'admin' ? ['all'] : newUserForm.permissions,
                  }),
                });
                const payload = await res.json().catch(() => ({}));
                if (!res.ok) {
                  setUserFormError(payload.error || 'Unable to create user.');
                  return;
                }
                notify(`User "${newUserForm.fullName.trim()}" created with ${newUserForm.role} role.`);
                setNewUserForm({
                  fullName: '',
                  email: '',
                  phone: '',
                  companyName: '',
                  gstin: '',
                  role: 'staff',
                  permissions: [...RBAC_ROLE_PRESETS.staff],
                });
                setShowAddUser(false);
                await loadDashboard();
              } catch {
                setUserFormError('Network error while creating user.');
              } finally {
                setCreatingUser(false);
              }
            };

            const saveRbacEdit = async (userId: number) => {
              try {
                const res = await authFetch(`/api/admin/users/${userId}/role`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    role: editingRbacRole,
                    permissions: editingRbacRole === 'admin' ? ['all'] : editingRbacPerms,
                  }),
                });
                const payload = await res.json().catch(() => ({}));
                if (!res.ok) {
                  notify(payload.error || 'Unable to update role & permissions.');
                  return;
                }
                notify('Role & permissions updated.');
                setEditingRbacUserId(null);
                await loadDashboard();
              } catch {
                notify('Network error while updating role.');
              }
            };

            return (
              <div className="space-y-4 text-xs">
                <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-extrabold text-[#101419]">
                        Customers, Employees & Role-Based Access Control
                      </h2>
                      <p className="text-neutral-500 mt-0.5">
                        Create team members or customers, assign roles, and control module permissions. Users sign in using their Email (Google) or a code on WhatsApp.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUserFormError('');
                        setShowAddUser((prev) => !prev);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFC107] px-3.5 py-2 text-xs font-extrabold text-[#101419] hover:bg-[#e5ad00] cursor-pointer"
                    >
                      {showAddUser ? <X className="h-4 w-4" /> : <UserPlus className="h-4 w-4" />}
                      <span>{showAddUser ? 'Close Form' : 'Add New User'}</span>
                    </button>
                  </div>

                  {showAddUser && (
                    <form
                      onSubmit={handleCreateUser}
                      className="rounded-xl border border-neutral-200 bg-[#F5F6F8] p-5 space-y-4"
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-extrabold text-[#101419]">Create New User & Assign Role</h3>
                        <span className="text-[11px] font-semibold text-neutral-500">Provide Email or Mobile (or both)</span>
                      </div>

                      {userFormError && (
                        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                          {userFormError}
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div className="space-y-1">
                          <label className="font-bold text-[#101419]">Full Name *</label>
                          <input
                            type="text"
                            required
                            value={newUserForm.fullName}
                            onChange={(e) => setNewUserForm((p) => ({ ...p, fullName: e.target.value }))}
                            placeholder="e.g. Amit Sharma"
                            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="font-bold text-[#101419]">Email ID (Google Login)</label>
                          <input
                            type="email"
                            value={newUserForm.email}
                            onChange={(e) => setNewUserForm((p) => ({ ...p, email: e.target.value }))}
                            placeholder="e.g. amit@company.com"
                            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="font-bold text-[#101419]">Mobile Number (WhatsApp Login)</label>
                          <input
                            type="tel"
                            value={newUserForm.phone}
                            onChange={(e) => setNewUserForm((p) => ({ ...p, phone: e.target.value }))}
                            placeholder="e.g. 9876543210"
                            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="font-bold text-[#101419]">Company Name (Optional)</label>
                          <input
                            type="text"
                            value={newUserForm.companyName}
                            onChange={(e) => setNewUserForm((p) => ({ ...p, companyName: e.target.value }))}
                            placeholder="e.g. Talwar Industries"
                            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="font-bold text-[#101419]">GSTIN (Optional)</label>
                          <input
                            type="text"
                            value={newUserForm.gstin}
                            onChange={(e) => setNewUserForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))}
                            placeholder="e.g. 09AMYPY1484G2Z1"
                            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs uppercase"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="font-bold text-[#101419]">Assign Role *</label>
                          <select
                            value={newUserForm.role}
                            onChange={(e) => {
                              const role = e.target.value as 'customer' | 'staff' | 'manager' | 'admin';
                              setNewUserForm((p) => ({
                                ...p,
                                role,
                                permissions: [...RBAC_ROLE_PRESETS[role]],
                              }));
                            }}
                            className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-xs font-bold"
                          >
                            <option value="customer">Customer (Storefront only)</option>
                            <option value="staff">Staff (Operations)</option>
                            <option value="manager">Manager (Catalog & Orders)</option>
                            <option value="admin">Admin (Full Access)</option>
                          </select>
                        </div>
                      </div>

                      {newUserForm.role !== 'customer' && (
                        <div className="space-y-2">
                          <div className="font-bold text-[#101419]">
                            {newUserForm.role === 'admin'
                              ? 'Permissions: Full Access to all modules'
                              : 'Module Permissions (customize according to requirement)'}
                          </div>
                          {newUserForm.role !== 'admin' && (
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                              {RBAC_PERMISSION_OPTIONS.map((perm) => (
                                <label
                                  key={perm.key}
                                  className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-2 cursor-pointer hover:border-[#FFC107]"
                                >
                                  <input
                                    type="checkbox"
                                    checked={newUserForm.permissions.includes(perm.key)}
                                    onChange={() => toggleNewUserPerm(perm.key)}
                                    className="accent-[#101419]"
                                  />
                                  <span className="font-semibold text-[#101419]">{perm.label}</span>
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setShowAddUser(false)}
                          className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-xs font-bold text-[#101419] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={creatingUser}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#101419] px-4 py-2 text-xs font-bold text-[#FFC107] disabled:opacity-60 cursor-pointer"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{creatingUser ? 'Creating...' : 'Create User'}</span>
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <input
                      type="text"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Search by name, email, phone, company or GSTIN..."
                      className="w-full sm:w-80 rounded-lg border border-neutral-300 px-3 py-2 text-xs"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(['all', 'admin', 'manager', 'staff', 'customer'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setUserRoleFilter(r)}
                          className={`rounded-lg px-3 py-1.5 text-[11px] font-bold uppercase cursor-pointer ${
                            userRoleFilter === r
                              ? 'bg-[#101419] text-[#FFC107]'
                              : 'bg-[#F5F6F8] text-neutral-700 hover:bg-neutral-200'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="bg-[#F5F6F8] border-b border-neutral-200">
                          <th className="p-3 text-left">User</th>
                          <th className="p-3 text-left">Company / GSTIN</th>
                          <th className="p-3 text-left">Permissions</th>
                          <th className="p-3 text-left">Role</th>
                          <th className="p-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-200">
                        {filteredUsers.length === 0 && (
                          <tr>
                            <td colSpan={5} className="p-6 text-center text-neutral-500">
                              No users match your search or role filter.
                            </td>
                          </tr>
                        )}
                        {filteredUsers.map((u) => {
                          const isEditingThis = editingRbacUserId === u.id;
                          const displayName = u.fullName || u.email || u.phone || `User #${u.id}`;
                          const perms = u.permissions || [];
                          const isInvited = Boolean(u.uid?.startsWith('invited:'));

                          return (
                            <tr key={u.id} className="align-top">
                              <td className="p-3">
                                <div className="font-bold text-[#101419]">{displayName}</div>
                                {u.email && <div className="font-mono text-neutral-500">{u.email}</div>}
                                {u.phone && <div className="font-mono text-neutral-500">{u.phone}</div>}
                                {!u.email && !u.phone && <div className="text-neutral-400">No contact added</div>}
                                {isInvited && (
                                  <div className="mt-1 text-[10px] font-bold uppercase text-[#FF8500]">
                                    Pending first sign-in
                                  </div>
                                )}
                              </td>
                              <td className="p-3">
                                {u.companyName || '—'} {u.gstin ? `· ${u.gstin}` : ''}
                              </td>
                              <td className="p-3">
                                {isEditingThis ? (
                                  <div className="space-y-2 max-w-md">
                                    {editingRbacRole === 'admin' ? (
                                      <span className="font-bold text-emerald-700">Full Access (All modules)</span>
                                    ) : editingRbacRole === 'customer' ? (
                                      <span className="text-neutral-500">Storefront customer access only</span>
                                    ) : (
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                        {RBAC_PERMISSION_OPTIONS.map((perm) => (
                                          <label key={perm.key} className="flex items-center gap-1.5 cursor-pointer">
                                            <input
                                              type="checkbox"
                                              checked={editingRbacPerms.includes(perm.key)}
                                              onChange={() =>
                                                setEditingRbacPerms((prev) =>
                                                  prev.includes(perm.key)
                                                    ? prev.filter((p) => p !== perm.key)
                                                    : [...prev, perm.key],
                                                )
                                              }
                                              className="accent-[#101419]"
                                            />
                                            <span>{perm.label}</span>
                                          </label>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                ) : u.role === 'admin' || perms.includes('all') ? (
                                  <span className="font-bold text-emerald-700">Full Access</span>
                                ) : perms.length > 0 ? (
                                  <span className="text-neutral-700">
                                    {perms
                                      .map((pk) => RBAC_PERMISSION_OPTIONS.find((o) => o.key === pk)?.label || pk)
                                      .join(', ')}
                                  </span>
                                ) : (
                                  <span className="text-neutral-400">
                                    {u.role === 'customer' ? 'Storefront only' : 'Default role access'}
                                  </span>
                                )}
                              </td>
                              <td className="p-3">
                                <select
                                  value={isEditingThis ? editingRbacRole : u.role}
                                  onChange={async (e) => {
                                    const nextRole = e.target.value as 'customer' | 'staff' | 'manager' | 'admin';
                                    if (isEditingThis) {
                                      setEditingRbacRole(nextRole);
                                      setEditingRbacPerms([...RBAC_ROLE_PRESETS[nextRole]]);
                                      return;
                                    }
                                    const res = await authFetch(`/api/admin/users/${u.id}/role`, {
                                      method: 'PUT',
                                      body: JSON.stringify({
                                        role: nextRole,
                                        permissions: RBAC_ROLE_PRESETS[nextRole],
                                      }),
                                    });
                                    const payload = await res.json().catch(() => ({}));
                                    if (!res.ok) {
                                      notify(payload.error || 'Unable to update role.');
                                      return;
                                    }
                                    notify('Role updated.');
                                    loadDashboard();
                                  }}
                                  className="rounded border border-neutral-300 px-2 py-1 font-bold"
                                >
                                  <option value="customer">Customer</option>
                                  <option value="staff">Staff</option>
                                  <option value="manager">Manager</option>
                                  <option value="admin">Admin</option>
                                </select>
                              </td>
                              <td className="p-3 text-right whitespace-nowrap">
                                {isEditingThis ? (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => saveRbacEdit(u.id)}
                                      className="rounded bg-[#101419] px-2.5 py-1 font-bold text-[#FFC107] cursor-pointer"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingRbacUserId(null)}
                                      className="rounded bg-neutral-200 px-2.5 py-1 font-bold text-[#101419] cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setConfirmDeleteUserId(null);
                                        setEditingRbacUserId(u.id);
                                        const r = (['customer', 'staff', 'manager', 'admin'].includes(u.role)
                                          ? u.role
                                          : 'customer') as 'customer' | 'staff' | 'manager' | 'admin';
                                        setEditingRbacRole(r);
                                        setEditingRbacPerms(
                                          perms.length > 0 && !perms.includes('all')
                                            ? [...perms]
                                            : [...RBAC_ROLE_PRESETS[r]],
                                        );
                                      }}
                                      className="inline-flex items-center gap-1 rounded border border-neutral-300 px-2.5 py-1 font-bold text-[#101419] hover:bg-[#F5F6F8] cursor-pointer"
                                    >
                                      <Pencil className="h-3 w-3" />
                                      <span>Permissions</span>
                                    </button>
                                    {(() => {
                                      const normalizedEmail = (u.email || '').toLowerCase();
                                      const isProtectedAccount =
                                        normalizedEmail === 'ravi02552@gmail.com' ||
                                        (Boolean(authStatus.email) && normalizedEmail === String(authStatus.email).toLowerCase());
                                      if (isProtectedAccount) return null;
                                      if (confirmDeleteUserId === u.id) {
                                        return (
                                          <>
                                            <button
                                              type="button"
                                              disabled={deletingUserId === u.id}
                                              onClick={async () => {
                                                setDeletingUserId(u.id);
                                                try {
                                                  const res = await authFetch(`/api/admin/users/${u.id}`, {
                                                    method: 'DELETE',
                                                  });
                                                  const payload = await res.json().catch(() => ({}));
                                                  if (!res.ok) {
                                                    notify(payload.error || 'Unable to delete user.');
                                                    return;
                                                  }
                                                  notify(`User "${displayName}" deleted.`);
                                                  setConfirmDeleteUserId(null);
                                                  await loadDashboard();
                                                } catch {
                                                  notify('Network error while deleting user.');
                                                } finally {
                                                  setDeletingUserId(null);
                                                }
                                              }}
                                              className="rounded bg-red-600 px-2.5 py-1 font-bold text-white hover:bg-red-700 disabled:opacity-60 cursor-pointer"
                                            >
                                              {deletingUserId === u.id ? 'Deleting...' : 'Confirm'}
                                            </button>
                                            <button
                                              type="button"
                                              disabled={deletingUserId === u.id}
                                              onClick={() => setConfirmDeleteUserId(null)}
                                              className="rounded bg-neutral-200 px-2.5 py-1 font-bold text-[#101419] cursor-pointer"
                                            >
                                              Cancel
                                            </button>
                                          </>
                                        );
                                      }
                                      return (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditingRbacUserId(null);
                                            setConfirmDeleteUserId(u.id);
                                          }}
                                          className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2.5 py-1 font-bold text-red-700 hover:bg-red-100 cursor-pointer"
                                        >
                                          <Trash2 className="h-3 w-3" />
                                          <span>Delete</span>
                                        </button>
                                      );
                                    })()}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            );
          })()}

          {data && section === 'reviews' && (
            <div className="space-y-6 text-xs">
              <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
                <h3 className="text-base font-extrabold text-[#101419]">Customer Reviews Moderation ({data.reviews.length})</h3>
                {data.reviews.length === 0 ? (
                  <p className="text-neutral-500 py-4">No reviews submitted yet.</p>
                ) : (
                  data.reviews.map((r) => (
                    <div key={r.id} className="border-b border-neutral-200 pb-3 flex justify-between items-start gap-4">
                      <div>
                        <div className="font-bold">{r.title} ({r.rating}/5)</div>
                        <div className="text-neutral-600">{r.comment}</div>
                        <div className="text-neutral-500 mt-0.5">{r.authorName} · Status: <strong>{r.status}</strong></div>
                      </div>
                      <div className="flex gap-2">
                        <button type="button" onClick={async () => { await authFetch(`/api/admin/reviews/${r.id}`, { method: 'PUT', body: JSON.stringify({ status: 'approved' }) }); loadDashboard(); }} className="rounded bg-emerald-700 px-2.5 py-1 font-bold text-white cursor-pointer">Approve</button>
                        <button type="button" onClick={async () => { await authFetch(`/api/admin/reviews/${r.id}`, { method: 'PUT', body: JSON.stringify({ status: 'rejected' }) }); loadDashboard(); }} className="rounded bg-neutral-200 px-2.5 py-1 font-bold text-[#101419] cursor-pointer">Reject</button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {data && section === 'tickets' && (
            <div className="space-y-6 text-xs">
              <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
                <h3 className="text-base font-extrabold text-[#101419]">Support Tickets ({data.tickets.length})</h3>
                {data.tickets.length === 0 ? (
                  <p className="text-neutral-500 py-4">No support tickets yet.</p>
                ) : (
                  data.tickets.map((t) => (
                    <div key={t.id} className="border border-neutral-200 rounded-lg p-4 space-y-2">
                      <div className="flex justify-between font-bold">
                        <span>{t.ticketNumber} · {t.subject}</span>
                        <span className="uppercase text-[#FF8500]">{t.status}</span>
                      </div>
                      <p className="text-neutral-600">{t.message}</p>
                      <input
                        defaultValue={t.adminReply}
                        placeholder="Write support reply and press Enter..."
                        onKeyDown={async (e) => {
                          if (e.key === 'Enter') {
                            await authFetch(`/api/admin/tickets/${t.id}`, {
                              method: 'PUT',
                              body: JSON.stringify({ status: 'resolved', adminReply: (e.target as HTMLInputElement).value }),
                            });
                            notify('Ticket resolved & replied.');
                            loadDashboard();
                          }
                        }}
                        className="w-full rounded border border-neutral-300 px-3 py-1.5"
                      />
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {data && section === 'bulk_csv' && (
            <div className="space-y-5 text-xs">
              <div>
                <h2 className="text-xl font-extrabold text-[#101419]">Bulk Import / Export</h2>
                <p className="text-xs text-neutral-600 mt-0.5">
                  Export your full product catalog, edit prices/stock/descriptions in Excel or Google Sheets, and re-upload CSV to update or add SKUs in bulk.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <button
                  type="button"
                  onClick={() => handleExportReport('products')}
                  className="rounded-xl border border-neutral-200 bg-white p-4 text-left hover:border-[#FFC107] cursor-pointer space-y-1"
                >
                  <div className="font-extrabold text-[#101419] flex items-center gap-2">
                    <Download className="h-4 w-4 text-[#FFC107]" />
                    Export Products CSV
                  </div>
                  <p className="text-[11px] text-neutral-500">All {data.products.length} products in round-trip import format</p>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportReport('inventory')}
                  className="rounded-xl border border-neutral-200 bg-white p-4 text-left hover:border-[#FFC107] cursor-pointer space-y-1"
                >
                  <div className="font-extrabold text-[#101419] flex items-center gap-2">
                    <Download className="h-4 w-4 text-[#FFC107]" />
                    Export Inventory CSV
                  </div>
                  <p className="text-[11px] text-neutral-500">Stock levels, HSN, GST &amp; warehouse snapshot</p>
                </button>
                <button
                  type="button"
                  onClick={() => handleExportReport('sales')}
                  className="rounded-xl border border-neutral-200 bg-white p-4 text-left hover:border-[#FFC107] cursor-pointer space-y-1"
                >
                  <div className="font-extrabold text-[#101419] flex items-center gap-2">
                    <Download className="h-4 w-4 text-[#FFC107]" />
                    Export Sales CSV
                  </div>
                  <p className="text-[11px] text-neutral-500">All {data.orders.length} orders, GST &amp; payment status</p>
                </button>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-sm font-extrabold text-[#101419]">Import Products from CSV</h3>
                  <div className="flex flex-wrap gap-2">
                    <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFC107] px-3.5 py-2 font-extrabold text-[#101419] hover:bg-[#E5AC00] cursor-pointer">
                      <Upload className="h-3.5 w-3.5" />
                      Upload .CSV File
                      <input type="file" accept=".csv,text/csv" className="sr-only" onChange={handleCsvFileSelect} />
                    </label>
                    <button
                      type="button"
                      onClick={handleDownloadSampleCsv}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3.5 py-2 font-bold text-[#101419] cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Sample CSV
                    </button>
                  </div>
                </div>
                {csvFileName && (
                  <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] flex justify-between">
                    <span>Loaded file: <strong>{csvFileName}</strong></span>
                    <button type="button" onClick={() => { setCsvFileName(''); setCsvText(SAMPLE_CSV_TEXT); setCsvResult(null); }} className="font-bold text-red-700 cursor-pointer">Reset</button>
                  </div>
                )}
                <div className="rounded-lg bg-neutral-50 border border-neutral-200 px-3 py-2 text-[11px] text-neutral-600 space-y-1">
                  <p><strong className="text-[#101419]">categorySlug:</strong> <span className="font-mono">{data.categories.map((c) => c.slug).join(', ')}</span></p>
                  <p><strong className="text-[#101419]">brandSlug:</strong> <span className="font-mono">{data.brands.map((b) => b.slug).join(', ')}</span></p>
                </div>
                <textarea rows={8} value={csvText} onChange={(e) => { setCsvText(e.target.value); setCsvResult(null); }} className="w-full rounded-lg border border-neutral-300 p-3 font-mono text-[11px]" />
                {csvResult && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-900 font-bold">
                    Import complete: {csvResult.created} created, {csvResult.updated} updated, {csvResult.skipped} skipped.
                  </div>
                )}
                <button type="button" disabled={csvImporting} onClick={handleBulkCsvImport} className="rounded-lg bg-[#101419] px-5 py-2.5 font-bold text-[#FFC107] disabled:opacity-60 cursor-pointer">
                  {csvImporting ? 'Importing CSV…' : 'Import / Update CSV Rows'}
                </button>
              </div>
            </div>
          )}

          {data && section === 'shipments' && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-extrabold text-[#101419]">Shipments &amp; Dispatch</h2>
                <button type="button" onClick={() => selectSection('orders')} className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 font-bold cursor-pointer">
                  All Orders
                </button>
              </div>
              {data.orders.length === 0 ? (
                <div className="rounded-xl border border-neutral-200 bg-white p-6 text-neutral-500">No shipments yet.</div>
              ) : (
                data.orders.map((ord) => (
                  <div key={ord.id} className="rounded-xl border border-neutral-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-mono font-extrabold text-[#101419]">{ord.orderNumber} · {ord.customerName}</div>
                      <div className="text-neutral-500">
                        {ord.shippingAddress.city}, {ord.shippingAddress.state} ({ord.shippingAddress.pincode}) · Status: <strong className="uppercase">{ord.orderStatus.replace(/_/g, ' ')}</strong> · Carrier: <strong>{ord.courierPartner || 'Unassigned'}</strong> · AWB: <span className="font-mono">{ord.awbNumber || 'Pending'}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {['confirmed', 'packing', 'ready_to_dispatch'].includes(ord.orderStatus) && (
                        <button type="button" onClick={() => openDispatch(ord)} className="rounded-lg bg-[#FFC107] px-3 py-1.5 font-extrabold text-[#101419] cursor-pointer">
                          Dispatch
                        </button>
                      )}
                      <button type="button" onClick={() => onOpenDoc('shipping_label', ord)} className="rounded-lg border border-neutral-300 px-3 py-1.5 font-bold cursor-pointer">
                        Label
                      </button>
                      <button type="button" onClick={() => onOpenDoc('packing_slip', ord)} className="rounded-lg border border-neutral-300 px-3 py-1.5 font-bold cursor-pointer">
                        Packing Slip
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {data && section === 'payments' && (
            <div className="space-y-5 text-xs">
              <h2 className="text-xl font-extrabold text-[#101419]">Payments &amp; COD Settlements</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-neutral-200 bg-white p-4">
                  <div className="text-neutral-500 font-semibold">Balance Due Before Dispatch</div>
                  <div className="mt-1 font-mono text-xl font-extrabold text-amber-700">{formatINR(data.kpis.balancePendingAmount)}</div>
                </div>
                <div className="rounded-xl border border-neutral-200 bg-white p-4">
                  <div className="text-neutral-500 font-semibold">Paid Online Revenue</div>
                  <div className="mt-1 font-mono text-xl font-extrabold text-emerald-700">{formatINR(data.kpis.paidOnlineRevenue)}</div>
                </div>
                <div className="rounded-xl border border-neutral-200 bg-white p-4">
                  <div className="text-neutral-500 font-semibold">COD Pending Collection</div>
                  <div className="mt-1 font-mono text-xl font-extrabold text-amber-700">{formatINR(data.kpis.codPendingAmount)}</div>
                </div>
                <div className="rounded-xl border border-neutral-200 bg-white p-4">
                  <div className="text-neutral-500 font-semibold">COD Settled</div>
                  <div className="mt-1 font-mono text-xl font-extrabold text-[#101419]">{formatINR(data.kpis.codSettledAmount)}</div>
                </div>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white divide-y divide-neutral-200">
                {data.orders.length === 0 ? (
                  <div className="p-6 text-neutral-500">No payment records yet.</div>
                ) : (
                  data.orders.map((ord) => (
                    <div key={ord.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-mono font-extrabold text-[#101419]">{ord.orderNumber} · {ord.customerName}</div>
                        <div className="text-neutral-500">
                          {ord.paymentMethod.toUpperCase()} · Status: <strong className="uppercase">{ord.paymentStatus.replace(/_/g, ' ')}</strong>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-extrabold text-sm">{formatINR(ord.totalInr)}</span>
                        {['pending', 'cod_advance_pending', 'cod_pending', 'balance_pending'].includes(ord.paymentStatus) && ord.orderStatus !== 'cancelled' && (
                          <button
                            type="button"
                            onClick={() => handleOrderUpdate(ord.id, { paymentStatus: ord.paymentMethod === 'cod' ? 'cod_settled' : 'paid' })}
                            className="rounded-lg border border-emerald-600 px-3 py-1.5 font-bold text-emerald-700 cursor-pointer"
                          >
                            Mark Settled
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {data && section === 'returns' && (() => {
            const retOrders = data.orders.filter((o) =>
              ['cancelled', 'return_requested', 'returned'].includes(o.orderStatus)
            );
            return (
              <div className="space-y-4 text-xs">
                <h2 className="text-xl font-extrabold text-[#101419]">Returns, Cancellations &amp; Refunds ({retOrders.length})</h2>
                {retOrders.length === 0 ? (
                  <div className="rounded-xl border border-neutral-200 bg-white p-6 text-neutral-500">
                    No return requests or cancelled orders right now.
                  </div>
                ) : (
                  retOrders.map((ord) => (
                    <div key={ord.id} className="rounded-xl border border-neutral-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-mono font-extrabold text-[#101419]">{ord.orderNumber} · {ord.customerName}</div>
                        <div className="text-neutral-500">
                          Order Status: <strong className="uppercase">{ord.orderStatus.replace(/_/g, ' ')}</strong> · Payment: <strong className="uppercase">{ord.paymentStatus}</strong>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold">{formatINR(ord.totalInr)}</span>
                        {(ord.orderStatus === 'return_requested' ||
                          (ord.orderStatus === 'returned' && ['shipped', 'reserved'].includes(ord.stockState))) && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleReturnedGoods(ord.id, 'good')}
                              className="rounded-lg bg-[#101419] px-3 py-1.5 font-bold text-[#FFC107] cursor-pointer"
                            >
                              Received: Add to Stock
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReturnedGoods(ord.id, 'damaged')}
                              className="rounded-lg border border-red-600 px-3 py-1.5 font-bold text-red-700 cursor-pointer"
                            >
                              Received: Damaged
                            </button>
                          </>
                        )}
                        {ord.stockState === 'restocked' && <span className="font-bold text-emerald-700">Added to stock</span>}
                        {ord.stockState === 'damaged' && <span className="font-bold text-red-700">Damaged, not in stock</span>}
                        {creditNoteButton(ord)}
                        {['refund_pending', 'refund_processing'].includes(ord.paymentStatus) && (
                          <button
                            type="button"
                            onClick={() => {
                              setRefundReference('');
                              setRefundOrder(ord);
                            }}
                            className="rounded-lg bg-[#FFC107] px-3 py-1.5 font-extrabold text-[#101419] cursor-pointer"
                          >
                            {ord.paymentGateway === 'phonepe' && ord.paymentStatus === 'refund_processing' ? 'Check PhonePe refund of' : 'Refund'} {formatINR(ord.refundAmountInr || 0)}
                          </button>
                        )}
                        {ord.paymentStatus === 'refunded' && ord.refundReference && (
                          <span className="font-mono text-emerald-700">Refunded · Ref {ord.refundReference}</span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            );
          })()}

          {data && section === 'invoices' && (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-extrabold text-[#101419]">Invoices, Credit Notes &amp; Delivery Challans</h2>
                <button type="button" onClick={() => selectSection('manual_orders')} className="rounded-lg bg-[#FFC107] px-3.5 py-2 font-extrabold text-[#101419] cursor-pointer">
                  + New Manual Order &amp; Challan
                </button>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white divide-y divide-neutral-200">
                {data.orders.length === 0 ? (
                  <div className="p-6 text-neutral-500">No invoices or challans generated yet.</div>
                ) : (
                  data.orders.map((ord) => {
                    const meta = parseOrderMetaNotes(ord.notes);
                    return (
                      <div key={ord.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="font-mono font-extrabold text-[#101419]">
                            {ord.invoiceNumber || `${ord.orderNumber} (invoice not issued)`} {meta.challanNumber ? `· ${meta.challanNumber}` : ''}
                          </div>
                          <div className="text-neutral-500">
                            {ord.customerName} {ord.companyName ? `(${ord.companyName})` : ''} · {ord.createdAt.slice(0, 10)} · {formatINR(ord.totalInr)}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {!ord.invoiceNumber && !['new', 'cancelled'].includes(ord.orderStatus) && (
                            <button
                              type="button"
                              onClick={() => runAction(`/api/admin/orders/${ord.id}/invoice`, 'POST', {}, 'Tax invoice number issued.')}
                              className="rounded-lg bg-[#FFC107] px-3 py-1.5 font-extrabold text-[#101419] cursor-pointer"
                            >
                              Issue Tax Invoice
                            </button>
                          )}
                          <button type="button" onClick={() => onOpenDoc('invoice', ord)} className="rounded-lg border border-neutral-300 px-3 py-1.5 font-bold cursor-pointer">
                            GST Invoice
                          </button>
                          {creditNoteButton(ord)}
                          <button type="button" onClick={() => onOpenDoc('challan', ord)} className="rounded-lg bg-[#101419] px-3 py-1.5 font-bold text-[#FFC107] cursor-pointer">
                            Delivery Challan
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {data && section === 'reports' && (
            <div className="space-y-5 text-xs">
              <h2 className="text-xl font-extrabold text-[#101419]">Reports &amp; Exports</h2>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-neutral-200 bg-white p-4">
                  <div className="text-neutral-500">Total Revenue</div>
                  <div className="font-mono text-xl font-extrabold text-[#101419] mt-1">{formatINR(data.kpis.totalRevenue)}</div>
                </div>
                <div className="rounded-xl border border-neutral-200 bg-white p-4">
                  <div className="text-neutral-500">Total Orders</div>
                  <div className="font-mono text-xl font-extrabold text-[#101419] mt-1">{data.kpis.totalOrders}</div>
                </div>
                <div className="rounded-xl border border-neutral-200 bg-white p-4">
                  <div className="text-neutral-500">Estimated Gross Profit</div>
                  <div className="font-mono text-xl font-extrabold text-emerald-700 mt-1">{formatINR(data.kpis.grossProfit)}</div>
                </div>
                <div className="rounded-xl border border-neutral-200 bg-white p-4">
                  <div className="text-neutral-500">Low Stock Alerts</div>
                  <div className="font-mono text-xl font-extrabold text-red-700 mt-1">{data.kpis.lowStockCount}</div>
                </div>
              </div>
              <div className="rounded-xl border border-neutral-200 bg-white p-6 flex flex-wrap gap-3">
                <button type="button" onClick={() => handleExportReport('sales')} className="inline-flex items-center gap-2 rounded-lg bg-[#101419] px-4 py-2.5 font-bold text-[#FFC107] cursor-pointer">
                  <Download className="h-4 w-4" /> Export Sales Report CSV
                </button>
                <button type="button" onClick={() => handleExportReport('inventory')} className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2.5 font-bold cursor-pointer">
                  <Download className="h-4 w-4" /> Export Inventory Report CSV
                </button>
                <button type="button" onClick={() => handleExportReport('products')} className="inline-flex items-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2.5 font-bold cursor-pointer">
                  <Download className="h-4 w-4" /> Export Full Product Catalog CSV
                </button>
              </div>
            </div>
          )}

          {data && section === 'security' && (
            <AdminSecurityPanel
              isFullAdmin={authStatus.role === 'admin'}
              notify={notify}
              onTwoFactorChange={(enabled) => setAuthStatus((prev) => ({ ...prev, twoFactorEnabled: enabled }))}
              onRestored={() => {
                void loadDashboard();
                onRefreshStorefront();
              }}
            />
          )}

          {data && section === 'ads' && (
            <AdminAdsPanel
              settings={data.settings}
              notify={notify}
              onSaved={() => {
                void loadDashboard();
                onRefreshStorefront();
              }}
            />
          )}

          {data && section === 'whatsapp_login' && <AdminWhatsAppLoginPanel />}

          {data && section === 'audit_logs' && (
            <div className="space-y-4 text-xs">
              <h2 className="text-xl font-extrabold text-[#101419]">Security &amp; Admin Audit Logs</h2>
              <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-3">
                <div className="max-h-[600px] overflow-y-auto divide-y divide-neutral-200 font-mono text-[11px]">
                  {data.auditLogs.map((log) => (
                    <div key={log.id} className="py-2.5 flex justify-between gap-4">
                      <span><strong>{log.action}</strong> · {log.entityType} ({log.entityId}) — {log.details}</span>
                      <span className="text-neutral-500 shrink-0">{log.actorEmail}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {data && section === 'settings' && settingsDraft && (
            <div className="space-y-6 text-xs">
              <div className="rounded-xl border border-neutral-200 bg-white p-6 space-y-4">
                <h3 className="text-base font-extrabold text-[#101419]">Business, Payment & Logistics Settings</h3>
                <div className="flex flex-wrap gap-3 text-xs">
                  <div className="rounded-lg bg-[#F5F6F8] px-3 py-2">
                    Razorpay: <strong>{gatewayLabel(data.integrations.razorpayMode, data.integrations)}</strong>
                  </div>
                  <div className="rounded-lg bg-[#F5F6F8] px-3 py-2">
                    PhonePe: <strong>{gatewayLabel(data.integrations.phonePeMode, data.integrations)}</strong>
                  </div>
                  <div className="rounded-lg bg-[#F5F6F8] px-3 py-2">
                    Delhivery: <strong>{!data.integrations.delhiveryConfigured ? 'No token' : data.integrations.delhiveryBookingEnabled ? 'PIN check and booking on' : 'PIN check only (booking off until payments are live)'}</strong>
                    {data.integrations.delhiveryConfigured && (
                      <div className={data.integrations.delhiveryTracking.error ? 'text-red-700' : 'text-neutral-600'}>
                        Live tracking:{' '}
                        {data.integrations.delhiveryTracking.error ||
                          (data.integrations.delhiveryTracking.checkedAt
                            ? `last checked ${new Date(data.integrations.delhiveryTracking.checkedAt).toLocaleString('en-IN')}`
                            : 'on, starts with the first dispatched order')}
                      </div>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="font-bold text-neutral-700">Legal Business Name</label>
                    <input value={settingsDraft.legalName} onChange={(e) => setSettingsDraft({ ...settingsDraft, legalName: e.target.value })} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2" />
                  </div>
                  <div>
                    <label className="font-bold text-neutral-700">Seller GSTIN</label>
                    <input value={settingsDraft.gstin} onChange={(e) => setSettingsDraft({ ...settingsDraft, gstin: e.target.value })} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                  </div>
                  <div>
                    <label className="font-bold text-neutral-700">WhatsApp Business Number (with country code)</label>
                    <input value={settingsDraft.whatsappNumber} onChange={(e) => setSettingsDraft({ ...settingsDraft, whatsappNumber: e.target.value })} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                  </div>
                  <div>
                    <label className="font-bold text-neutral-700">Support Phone</label>
                    <input value={settingsDraft.supportPhone} onChange={(e) => setSettingsDraft({ ...settingsDraft, supportPhone: e.target.value })} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2" />
                  </div>
                  <div>
                    <label className="font-bold text-neutral-700">Support Email (new order alerts also come here)</label>
                    <input type="email" value={settingsDraft.supportEmail} onChange={(e) => setSettingsDraft({ ...settingsDraft, supportEmail: e.target.value })} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2" />
                  </div>
                  <div>
                    <label className="font-bold text-neutral-700">COD Max Order Limit (INR)</label>
                    <input type="number" value={settingsDraft.codMaxOrderInr} onChange={(e) => setSettingsDraft({ ...settingsDraft, codMaxOrderInr: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                  </div>
                  <div>
                    <label className="font-bold text-neutral-700">Free Shipping Threshold (INR, 0 = free on all orders)</label>
                    <input type="number" value={settingsDraft.freeShippingThresholdInr} onChange={(e) => setSettingsDraft({ ...settingsDraft, freeShippingThresholdInr: Number(e.target.value) })} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                  </div>
                </div>
                <div className="border-t border-neutral-200 pt-4 space-y-3">
                  <h4 className="text-sm font-extrabold text-[#101419]">Contact Details in the Policies</h4>
                  <p className="text-neutral-600">
                    The policy pages and Contact Us show these, together with the support phone, support email, business name and GSTIN above. Change them here and every page changes.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {(
                      [
                        ['warehouseAddress', 'Business & Dispatch Address (also on invoices and the footer)', ''],
                        ['supportHours', 'Support Hours', POLICY_CONTACT_DEFAULTS.supportHours],
                        ['grievanceOfficerName', 'Grievance Officer Name', POLICY_CONTACT_DEFAULTS.grievanceOfficerName],
                        ['legalAdvisorName', 'Legal Advisor Name (blank hides it)', POLICY_CONTACT_DEFAULTS.legalAdvisorName],
                        ['legalAdvisorAddress', 'Legal Advisor Office Address (blank hides it)', POLICY_CONTACT_DEFAULTS.legalAdvisorAddress],
                      ] as const
                    ).map(([key, label, fallback]) => (
                      <label key={key} className="block font-bold text-neutral-700">
                        {label}
                        <input
                          value={settingsDraft[key] ?? fallback}
                          maxLength={250}
                          onChange={(e) => setSettingsDraft({ ...settingsDraft, [key]: e.target.value })}
                          className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-normal"
                        />
                      </label>
                    ))}
                  </div>
                </div>
                <div className="border-t border-neutral-200 pt-4 space-y-3">
                  <h4 className="text-sm font-extrabold text-[#101419]">Social Media Handles (Follow Links)</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="font-bold text-neutral-700">Facebook Page URL</label>
                      <input
                        type="url"
                        placeholder="https://facebook.com/..."
                        value={settingsDraft.facebookUrl || ''}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, facebookUrl: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">Instagram Profile URL</label>
                      <input
                        type="url"
                        placeholder="https://instagram.com/..."
                        value={settingsDraft.instagramUrl || ''}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, instagramUrl: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-neutral-700">YouTube Channel URL</label>
                      <input
                        type="url"
                        placeholder="https://youtube.com/@..."
                        value={settingsDraft.youtubeUrl || ''}
                        onChange={(e) => setSettingsDraft({ ...settingsDraft, youtubeUrl: e.target.value })}
                        className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono"
                      />
                    </div>
                  </div>
                </div>
                <label className="flex items-center gap-2 font-bold">
                  <input type="checkbox" checked={settingsDraft.codEnabled} onChange={(e) => setSettingsDraft({ ...settingsDraft, codEnabled: e.target.checked })} />
                  Enable Cash on Delivery (COD)
                </label>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-3 font-bold">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={settingsDraft.advanceEnabled ?? true} onChange={(e) => setSettingsDraft({ ...settingsDraft, advanceEnabled: e.target.checked })} />
                    Advance booking: orders above ₹
                  </label>
                  <input type="number" min={0} aria-label="Advance booking for orders above (INR)" value={settingsDraft.advanceAboveInr ?? 10000} onChange={(e) => setSettingsDraft({ ...settingsDraft, advanceAboveInr: Number(e.target.value) })} className="w-28 rounded-lg border border-neutral-300 px-3 py-2 font-mono font-normal" />
                  <span>can be booked with</span>
                  <input type="number" min={1} max={99} aria-label="Advance percent" value={settingsDraft.advancePercent ?? 30} onChange={(e) => setSettingsDraft({ ...settingsDraft, advancePercent: Number(e.target.value) })} className="w-20 rounded-lg border border-neutral-300 px-3 py-2 font-mono font-normal" />
                  <span>% advance, and the rest before dispatch. The policies follow.</span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await authFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(settingsDraft) });
                    if (res.ok) {
                      notify('Settings updated.');
                      onRefreshStorefront();
                    } else {
                      const err = (await res.json().catch(() => ({}))) as { error?: string };
                      notify(err.error || 'Unable to save settings.');
                    }
                  }}
                  className="rounded-lg bg-[#FFC107] px-5 py-2.5 font-extrabold text-[#101419] cursor-pointer"
                >
                  Save Business Settings
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      {dispatchOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form onSubmit={handleDispatch} className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 text-xs">
            <h3 className="text-base font-extrabold">Dispatch {dispatchOrder.orderNumber}</h3>
            <label className="block font-bold text-neutral-700">
              Courier / Transporter
              <input required value={dispatchCourier} onChange={(e) => setDispatchCourier(e.target.value)} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal" />
            </label>
            <label className="block font-bold text-neutral-700">
              AWB / LR Number
              <input
                required={!data?.integrations.delhiveryBookingEnabled}
                value={dispatchAwb}
                onChange={(e) => setDispatchAwb(e.target.value)}
                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono text-sm font-normal"
              />
            </label>
            <p className="text-neutral-600">
              {data?.integrations.delhiveryBookingEnabled
                ? 'Leave the number empty to book with Delhivery automatically.'
                : 'Enter the number printed on the courier receipt. The customer sees it on the tracking page.'}
            </p>
            {toast && <p role="alert" className="font-semibold text-red-700">{toast}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDispatchOrder(null)} className="rounded-lg border border-neutral-300 px-4 py-2 font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={actionBusy} className="rounded-lg bg-[#FFC107] px-4 py-2 font-extrabold text-[#101419] disabled:opacity-50 cursor-pointer">Mark Dispatched</button>
            </div>
          </form>
        </div>
      )}

      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form onSubmit={handleCancelOrder} role="dialog" aria-modal="true" aria-label="Cancel order" className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 text-xs">
            <h3 className="text-base font-extrabold">Cancel order {cancelTarget.orderNumber}?</h3>
            <p className="text-sm text-neutral-700">
              {cancelTarget.customerName} · {formatINR(cancelTarget.totalInr)}. The items go back to stock, any money received is
              listed for refund, and the customer gets an email if email is set up.
            </p>
            {cancelTarget.invoiceNumber && (
              <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-[#101419]">
                Tax invoice {cancelTarget.invoiceNumber} is already issued, so a GST credit note is made with this cancellation. The order
                can&apos;t be reopened after that.
              </p>
            )}
            <label className="block font-bold text-neutral-700">
              Reason (the customer can see it)
              <input
                required
                minLength={3}
                maxLength={300}
                autoFocus
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-base font-normal"
              />
            </label>
            {toast && <p role="alert" className="font-semibold text-red-700">{toast}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setCancelTarget(null)} className="rounded-lg border border-neutral-300 px-4 py-2 font-bold cursor-pointer">Keep Order</button>
              <button type="submit" disabled={actionBusy} className="rounded-lg bg-[#C01818] px-4 py-2 font-extrabold text-white disabled:opacity-50 cursor-pointer">Yes, Cancel Order</button>
            </div>
          </form>
        </div>
      )}

      {reopenTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form onSubmit={handleReopenOrder} role="dialog" aria-modal="true" aria-label="Reopen order" className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 text-xs">
            <h3 className="text-base font-extrabold">Reopen order {reopenTarget.orderNumber}?</h3>
            <p className="text-sm text-neutral-700">
              The order becomes confirmed again, its stock is held again and any waiting refund is removed. The customer is not told
              automatically, so call them first.
            </p>
            {toast && <p role="alert" className="font-semibold text-red-700">{toast}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReopenTarget(null)} className="rounded-lg border border-neutral-300 px-4 py-2 font-bold cursor-pointer">Keep Cancelled</button>
              <button type="submit" disabled={actionBusy} className="rounded-lg bg-[#FFC107] px-4 py-2 font-extrabold text-[#101419] disabled:opacity-50 cursor-pointer">Yes, Reopen</button>
            </div>
          </form>
        </div>
      )}

      {refundOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form onSubmit={handleRefund} className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 text-xs">
            <h3 className="text-base font-extrabold">
              Refund {formatINR(refundOrder.refundAmountInr || 0)} for {refundOrder.orderNumber}
            </h3>
            <p className="text-neutral-600">
              {gatewayRefund
                ? `Leave the reference empty to refund through ${gatewayRefund}. If you already paid the customer another way, enter that reference.`
                : refundOrder.balancePaymentId
                  ? `This order was paid in two parts (${refundOrder.razorpayPaymentId} and ${refundOrder.balancePaymentId}). Refund both in the payment gateway dashboard, or pay the customer by bank or UPI, then enter the reference. This only records the refund.`
                  : 'Pay the customer by bank or UPI first, then enter the transaction reference. This only records the refund.'}
            </p>
            <label className="block font-bold text-neutral-700">
              Bank / UPI Reference
              <input
                required={!gatewayRefund}
                minLength={4}
                value={refundReference}
                onChange={(e) => setRefundReference(e.target.value)}
                className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono text-sm font-normal"
              />
            </label>
            {toast && <p role="alert" className="font-semibold text-red-700">{toast}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRefundOrder(null)} className="rounded-lg border border-neutral-300 px-4 py-2 font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={actionBusy} className="rounded-lg bg-[#FFC107] px-4 py-2 font-extrabold text-[#101419] disabled:opacity-50 cursor-pointer">
                {refundReference ? 'Record Refund' : 'Refund Now'}
              </button>
            </div>
          </form>
        </div>
      )}

      {convertQuote && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form onSubmit={handleConvertQuote} className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 text-xs">
            <h3 className="text-base font-extrabold">Delivery Address for {convertQuote.quoteNumber}</h3>
            <p className="text-neutral-600">Customer wrote: {convertQuote.deliveryLocation}</p>
            <input required placeholder="Street address *" value={convertAddr.line1} onChange={(e) => setConvertAddr({ ...convertAddr, line1: e.target.value })} className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm" />
            <div className="grid grid-cols-2 gap-3">
              <input required placeholder="City *" value={convertAddr.city} onChange={(e) => setConvertAddr({ ...convertAddr, city: e.target.value })} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm" />
              <input required maxLength={6} placeholder="PIN code *" value={convertAddr.pincode} onChange={(e) => setConvertAddr({ ...convertAddr, pincode: e.target.value.replace(/\D/g, '') })} className="rounded-lg border border-neutral-300 px-3 py-2 font-mono text-sm" />
            </div>
            <StateSelect value={convertAddr.state} onChange={(state) => setConvertAddr({ ...convertAddr, state })} className="w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm" />
            {toast && <p role="alert" className="font-semibold text-red-700">{toast}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConvertQuote(null)} className="rounded-lg border border-neutral-300 px-4 py-2 font-bold cursor-pointer">Cancel</button>
              <button type="submit" disabled={actionBusy} className="rounded-lg bg-[#FFC107] px-4 py-2 font-extrabold text-[#101419] disabled:opacity-50 cursor-pointer">Create Order</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
