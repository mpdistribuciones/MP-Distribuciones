import React, { useState, useMemo, useRef } from 'react';
import {
  X,
  Search,
  Plus,
  Minus,
  Trash2,
  UserCheck,
  User as UserIcon,
  UserPlus,
  Store,
  CheckCircle2,
  Clock,
  AlertTriangle,
  FileSpreadsheet,
  ShoppingBag,
  RotateCcw,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CartItem, DeliveryMethod, InvoiceType, Order, Product, User } from '../types';
import { cleanFloat, formatARS, getProductPriceARS } from '../lib/supabase';
import { resolveProductImageUrl } from '../lib/constants';
import { exportOrderToExcel } from '../utils/exportUtils';

interface AdminCreateOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type CustomerMode = 'registered' | 'consumidor_final' | 'walk_in';

export const AdminCreateOrderModal: React.FC<AdminCreateOrderModalProps> = ({
  isOpen,
  onClose,
}) => {
  const {
    products,
    b2bUsers,
    exchangeRate,
    dollarRates,
    createAdminOrder,
  } = useApp();

  // Customer state
  const [customerMode, setCustomerMode] = useState<CustomerMode>('registered');
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [cfReferenceName, setCfReferenceName] = useState('');
  const [walkInName, setWalkInName] = useState('');
  const [walkInCuit, setWalkInCuit] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');

  // Order metadata
  const [invoiceType, setInvoiceType] = useState<InvoiceType>('Consumidor Final');
  const [deliveryMethod, setDeliveryMethod] = useState<DeliveryMethod>('pickup');
  const [shippingAddress, setShippingAddress] = useState('');
  const [notes, setNotes] = useState('');

  // Product selection & cart
  const [productSearch, setProductSearch] = useState('');
  const [items, setItems] = useState<CartItem[]>([]);
  const [pendingProductToAdd, setPendingProductToAdd] = useState<Product | null>(null);
  const [pendingQtyStr, setPendingQtyStr] = useState('1');
  const productSearchInputRef = useRef<HTMLInputElement | null>(null);

  // Processing, shortages, success
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [shortages, setShortages] = useState<
    { item: CartItem; available: number; requested: number }[] | null
  >(null);
  const [createdOrder, setCreatedOrder] = useState<Order | null>(null);

  const getProductExactARS = (p: Product): number => {
    const rateKey =
      p.dollarRateKey === 'dolar2' || p.dollarRateKey === 'dolar3' ? p.dollarRateKey : 'dolar1';
    const rate = dollarRates[rateKey]?.rate || exchangeRate;
    return getProductPriceARS(p, rate);
  };

  // Filtered registered clients (approved first)
  const filteredCustomers = useMemo(() => {
    const sorted = [...b2bUsers].sort((a, b) => {
      if (a.status === 'aprobado' && b.status !== 'aprobado') return -1;
      if (b.status === 'aprobado' && a.status !== 'aprobado') return 1;
      return a.businessName.localeCompare(b.businessName, 'es');
    });

    const q = customerSearch.trim().toLowerCase();
    if (!q) return sorted.slice(0, 8);
    return sorted
      .filter(
        (u) =>
          u.businessName.toLowerCase().includes(q) ||
          (u.cuit || '').toLowerCase().includes(q) ||
          (u.phone || '').toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q)
      )
      .slice(0, 10);
  }, [b2bUsers, customerSearch]);

  // Filtered products
  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return products
      .filter((p) => {
        const hay = `${p.name} ${p.category} ${p.subcategory || ''}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .sort((a, b) => {
        // Priorizar productos con stock disponible
        if (a.stockQuantity > 0 && b.stockQuantity <= 0) return -1;
        if (b.stockQuantity > 0 && a.stockQuantity <= 0) return 1;
        return a.name.localeCompare(b.name, 'es');
      })
      .slice(0, 12);
  }, [products, productSearch]);

  const totalUnits = useMemo(
    () => items.reduce((acc, it) => acc + it.quantity, 0),
    [items]
  );

  const totalARS = useMemo(
    () =>
      cleanFloat(
        items.reduce((acc, it) => acc + getProductExactARS(it.product) * it.quantity, 0)
      ),
    [items, dollarRates, exchangeRate]
  );

  const resetForm = () => {
    setCustomerMode('registered');
    setCustomerSearch('');
    setSelectedUser(null);
    setCfReferenceName('');
    setWalkInName('');
    setWalkInCuit('');
    setWalkInPhone('');
    setInvoiceType('Consumidor Final');
    setDeliveryMethod('pickup');
    setShippingAddress('');
    setNotes('');
    setProductSearch('');
    setItems([]);
    setPendingProductToAdd(null);
    setPendingQtyStr('1');
    setFormError(null);
    setShortages(null);
    setCreatedOrder(null);
  };

  const handleClose = () => {
    if (isSubmitting) return;
    resetForm();
    onClose();
  };

  if (!isOpen) return null;

  const openQuantityPrompt = (prod: Product) => {
    setFormError(null);
    setShortages(null);
    setPendingProductToAdd(prod);
    setPendingQtyStr('1');
  };

  const confirmAddPendingProduct = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!pendingProductToAdd) return;

    const qty = parseInt(pendingQtyStr, 10);
    const safeQty = Number.isFinite(qty) && qty >= 1 ? qty : 1;
    const prod = pendingProductToAdd;

    setItems((prev) => {
      const idx = prev.findIndex((it) => it.product.id === prod.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], quantity: copy[idx].quantity + safeQty };
        return copy;
      }
      return [...prev, { product: prod, quantity: safeQty }];
    });

    setPendingProductToAdd(null);
    setPendingQtyStr('1');
    setProductSearch('');
    setTimeout(() => {
      productSearchInputRef.current?.focus();
    }, 30);
  };

  const handleQuantityChange = (productId: string, nextQty: number) => {
    setShortages(null);
    if (nextQty <= 0) {
      setItems((prev) => prev.filter((it) => it.product.id !== productId));
      return;
    }
    setItems((prev) =>
      prev.map((it) => (it.product.id === productId ? { ...it, quantity: nextQty } : it))
    );
  };

  const handleSelectCustomerMode = (mode: CustomerMode) => {
    setCustomerMode(mode);
    setFormError(null);
    if (mode === 'consumidor_final') {
      setInvoiceType('Consumidor Final');
    }
  };

  const handleSubmit = async (confirmImmediately: boolean, allowNegativeStock = false) => {
    setFormError(null);

    if (items.length === 0) {
      setFormError('Agregá al menos un producto al pedido.');
      return;
    }

    let userId: string | undefined;
    let userBusinessName = 'Consumidor Final';
    let buyerName = 'Consumidor Final';
    let cuit = '';
    let phone = '';

    if (customerMode === 'registered') {
      if (!selectedUser) {
        setFormError('Seleccioná un cliente registrado o elegí "Consumidor Final".');
        return;
      }
      userId = selectedUser.id;
      userBusinessName = selectedUser.businessName;
      buyerName = selectedUser.businessName;
      cuit = selectedUser.cuit || '';
      phone = selectedUser.phone || '';
    } else if (customerMode === 'consumidor_final') {
      const ref = cfReferenceName.trim();
      userBusinessName = ref ? `Consumidor Final (${ref})` : 'Consumidor Final';
      buyerName = userBusinessName;
    } else {
      if (!walkInName.trim()) {
        setFormError('Ingresá el nombre o razón social del cliente eventual.');
        return;
      }
      userBusinessName = walkInName.trim();
      buyerName = walkInName.trim();
      cuit = walkInCuit.trim();
      phone = walkInPhone.trim();
    }

    setIsSubmitting(true);
    try {
      const res = await createAdminOrder({
        userId,
        userBusinessName,
        buyerName,
        cuit,
        phone,
        deliveryMethod,
        shippingAddress:
          deliveryMethod === 'pickup'
            ? 'Retiro en Local (San Nicolás 2277, Rosario)'
            : shippingAddress.trim(),
        invoiceType,
        notes: notes.trim() || 'Pedido generado en local (Mostrador)',
        items,
        confirmImmediately,
        allowNegativeStock,
      });

      if (res.success && res.order) {
        setShortages(null);
        setCreatedOrder(res.order);
      } else if (res.error === 'stock_shortage' && res.shortages) {
        setShortages(res.shortages);
      } else if (res.error) {
        setFormError(res.error);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/65 backdrop-blur-xs animate-fadeIn"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-4xl max-h-[94vh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-slate-800"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-600 flex items-center justify-center shadow-sm shrink-0">
              <Store className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-black tracking-tight">
                Nuevo Pedido de Mostrador (Local)
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-300">
                Precios exactos de lista ($ ARS) · Al confirmar descuenta stock en la web y Google Sheets
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white transition-colors cursor-pointer"
            title="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {createdOrder ? (
          /* SUCCESS VIEW */
          <div className="p-6 sm:p-8 flex-1 overflow-y-auto flex flex-col items-center justify-center text-center space-y-5">
            <div
              className={`w-16 h-16 rounded-2xl flex items-center justify-center ${
                createdOrder.status === 'confirmado'
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-amber-100 text-amber-700'
              }`}
            >
              {createdOrder.status === 'confirmado' ? (
                <CheckCircle2 className="w-9 h-9" />
              ) : (
                <Clock className="w-9 h-9" />
              )}
            </div>

            <div className="space-y-1.5">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
                  createdOrder.status === 'confirmado'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {createdOrder.status === 'confirmado'
                  ? 'Confirmado y Cerrado · Stock Descontado'
                  : 'Guardado como Pendiente (sin descontar stock)'}
              </span>
              <h4 className="text-2xl font-black text-slate-900">
                Pedido #{createdOrder.orderNumber}
              </h4>
              <p className="text-sm text-slate-600">
                Cliente: <strong className="text-slate-900">{createdOrder.buyerName}</strong>
              </p>
            </div>

            <div className="w-full max-w-md rounded-xl bg-slate-50 border border-slate-200 p-4 grid grid-cols-2 gap-3 text-left text-xs">
              <div>
                <div className="text-slate-400 font-semibold uppercase text-[10px]">Artículos</div>
                <div className="font-bold text-slate-900 mt-0.5">
                  {createdOrder.items.length} prods. ({createdOrder.items.reduce((s, i) => s + i.quantity, 0)} un.)
                </div>
              </div>
              <div className="text-right">
                <div className="text-slate-400 font-semibold uppercase text-[10px]">Total ($ ARS)</div>
                <div className="font-black text-base text-slate-900 mt-0.5">
                  $ {formatARS(createdOrder.totalARS || 0)}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => exportOrderToExcel(createdOrder, exchangeRate)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition-colors cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Exportar a Excel</span>
              </button>

              <button
                type="button"
                onClick={resetForm}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Cargar otro pedido</span>
              </button>

              <button
                type="button"
                onClick={handleClose}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition-colors cursor-pointer"
              >
                <span>Cerrar</span>
              </button>
            </div>
          </div>
        ) : (
          /* ORDER FORM */
          <>
            <div className="p-4 sm:p-5 flex-1 overflow-y-auto space-y-5">
              {formError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Shortage Warning Banner */}
              {shortages && shortages.length > 0 && (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs">
                      <div className="font-bold text-sm">
                        Stock insuficiente en {shortages.length}{' '}
                        {shortages.length === 1 ? 'artículo' : 'artículos'}
                      </div>
                      <ul className="list-disc pl-4 space-y-0.5 text-amber-900">
                        {shortages.map((s) => (
                          <li key={s.item.product.id}>
                            <strong>{s.item.product.name}</strong>: pedís{' '}
                            <strong>{s.requested}</strong> y hay{' '}
                            <strong>{s.available}</strong> en stock.
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-7">
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => handleSubmit(true, true)}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Confirmar igual (dejar stock en 0 / negativo)
                    </button>
                    <button
                      type="button"
                      onClick={() => setShortages(null)}
                      className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 font-bold text-xs transition-colors cursor-pointer"
                    >
                      Ajustar cantidades
                    </button>
                  </div>
                </div>
              )}

              {/* SECTION 1: CUSTOMER SELECTION */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                    1. Cliente
                  </span>
                  <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 gap-1">
                    <button
                      type="button"
                      onClick={() => handleSelectCustomerMode('registered')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        customerMode === 'registered'
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Cliente Registrado</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectCustomerMode('consumidor_final')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        customerMode === 'consumidor_final'
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <UserIcon className="w-3.5 h-3.5" />
                      <span>Consumidor Final</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectCustomerMode('walk_in')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                        customerMode === 'walk_in'
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Eventual</span>
                    </button>
                  </div>
                </div>

                {customerMode === 'registered' && (
                  <div>
                    {selectedUser ? (
                      <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-blue-50 border border-blue-200">
                        <div className="min-w-0">
                          <div className="font-bold text-sm text-slate-900 truncate">
                            {selectedUser.businessName}
                          </div>
                          <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5 mt-0.5">
                            {selectedUser.cuit && <span>CUIT: {selectedUser.cuit}</span>}
                            {selectedUser.phone && <span>Tel: {selectedUser.phone}</span>}
                            {selectedUser.city && <span>{selectedUser.city}</span>}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUser(null);
                            setCustomerSearch('');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-white border border-blue-200 text-blue-700 hover:bg-blue-100 text-xs font-bold shrink-0 cursor-pointer"
                        >
                          Cambiar
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="relative">
                          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={customerSearch}
                            onChange={(e) => setCustomerSearch(e.target.value)}
                            placeholder="Buscar cliente registrado por nombre, CUIT, teléfono o email..."
                            className="w-full pl-9 pr-3 py-2 rounded-xl bg-white border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                          />
                        </div>
                        {filteredCustomers.length > 0 ? (
                          <div className="max-h-36 overflow-y-auto rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                            {filteredCustomers.map((u) => (
                              <button
                                key={u.id}
                                type="button"
                                onClick={() => setSelectedUser(u)}
                                className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-blue-50/70 transition-colors cursor-pointer"
                              >
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-slate-900 truncate">
                                    {u.businessName}
                                  </div>
                                  <div className="text-[11px] text-slate-500 truncate">
                                    {[u.cuit, u.phone, u.city].filter(Boolean).join(' · ')}
                                  </div>
                                </div>
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                                    u.status === 'aprobado'
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {u.status === 'aprobado' ? 'Aprobado' : u.status}
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <div className="text-xs text-slate-500 px-1">
                            No se encontraron clientes registrados con esa búsqueda.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {customerMode === 'consumidor_final' && (
                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 p-3 rounded-xl bg-white border border-slate-200">
                    <div className="text-xs text-slate-600 shrink-0">
                      Se registrará como <strong className="text-slate-900">Consumidor Final</strong>.
                    </div>
                    <input
                      type="text"
                      value={cfReferenceName}
                      onChange={(e) => setCfReferenceName(e.target.value)}
                      placeholder="Referencia opcional (ej: Juan / Mostrador)..."
                      className="flex-1 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}

                {customerMode === 'walk_in' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      value={walkInName}
                      onChange={(e) => setWalkInName(e.target.value)}
                      placeholder="Nombre o Razón Social *"
                      className="px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs focus:outline-none focus:border-blue-500"
                    />
                    <input
                      type="text"
                      value={walkInCuit}
                      onChange={(e) => setWalkInCuit(e.target.value)}
                      placeholder="CUIT / DNI (opcional)"
                      className="px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs focus:outline-none focus:border-blue-500"
                    />
                    <input
                      type="text"
                      value={walkInPhone}
                      onChange={(e) => setWalkInPhone(e.target.value)}
                      placeholder="Teléfono / WhatsApp (opcional)"
                      className="px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}

                {/* Compact Invoice / Delivery / Notes row */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Facturación
                    </label>
                    <select
                      value={invoiceType}
                      onChange={(e) => setInvoiceType(e.target.value as InvoiceType)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-medium focus:outline-none focus:border-blue-500"
                    >
                      <option value="Consumidor Final">Consumidor Final</option>
                      <option value="Remito">Remito</option>
                      <option value="Factura A">Factura A</option>
                      <option value="Factura B">Factura B</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Entrega
                    </label>
                    <select
                      value={deliveryMethod}
                      onChange={(e) => setDeliveryMethod(e.target.value as DeliveryMethod)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-medium focus:outline-none focus:border-blue-500"
                    >
                      <option value="pickup">Retiro en Local (San Nicolás 2277)</option>
                      <option value="rosario_delivery">Cadetería Rosario</option>
                      <option value="interior_shipping">Envío / Expreso al Interior</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Observaciones (opcional)
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Ej: Efectivo, Transferencia..."
                      className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                {deliveryMethod !== 'pickup' && (
                  <input
                    type="text"
                    value={shippingAddress}
                    onChange={(e) => setShippingAddress(e.target.value)}
                    placeholder="Dirección de entrega o expreso..."
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs focus:outline-none focus:border-blue-500"
                  />
                )}
              </div>

              {/* SECTION 2: PRODUCT SEARCH */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
                    2. Agregar Productos (Precio exacto de lista)
                  </span>
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    ref={productSearchInputRef}
                    type="text"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Escribí nombre o rubro del producto para agregar al pedido..."
                    className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-white border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                  />
                  {productSearch && (
                    <button
                      type="button"
                      onClick={() => setProductSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {productSearch.trim() && (
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 shadow-sm">
                    {filteredProducts.length === 0 ? (
                      <div className="p-4 text-center text-xs text-slate-500">
                        No se encontraron artículos para "{productSearch}".
                      </div>
                    ) : (
                      filteredProducts.map((prod) => {
                        const unitARS = getProductExactARS(prod);
                        const inOrder = items.find((it) => it.product.id === prod.id);
                        return (
                          <div
                            key={prod.id}
                            onClick={() => openQuantityPrompt(prod)}
                            className="p-2.5 flex items-center justify-between gap-2.5 hover:bg-blue-50/60 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <img
                                src={resolveProductImageUrl(prod.imageUrl)}
                                alt={prod.name}
                                loading="lazy"
                                className="w-9 h-9 object-contain rounded-lg border border-slate-200 bg-white p-0.5 shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-slate-900 truncate">
                                  {prod.name}
                                </div>
                                <div className="flex items-center gap-2 mt-0.5 text-[11px]">
                                  <span className="text-slate-400 truncate">{prod.category}</span>
                                  <span
                                    className={`font-bold ${
                                      prod.stockQuantity > 0
                                        ? 'text-emerald-700'
                                        : 'text-rose-600'
                                    }`}
                                  >
                                    Stock: {prod.stockQuantity} u.
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className="text-xs font-black text-slate-900">
                                $ {formatARS(unitARS)}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openQuantityPrompt(prod);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs transition-colors cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>{inOrder ? `En lista (${inOrder.quantity})` : 'Seleccionar'}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              {/* SECTION 3: ORDER ITEMS */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-extrabold uppercase tracking-wider text-slate-600">
                  <span>
                    3. Detalle del Pedido ({items.length}{' '}
                    {items.length === 1 ? 'producto' : 'productos'} · {totalUnits} un.)
                  </span>
                  <span>Subtotal</span>
                </div>

                {items.length === 0 ? (
                  <div className="p-7 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 text-center space-y-1.5">
                    <ShoppingBag className="w-6 h-6 text-slate-400 mx-auto" />
                    <p className="text-xs text-slate-500 font-medium">
                      Buscá productos arriba para empezar a armar el pedido del cliente.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 overflow-hidden">
                    {items.map((it) => {
                      const unitARS = getProductExactARS(it.product);
                      const subARS = cleanFloat(unitARS * it.quantity);
                      const exceedsStock = it.quantity > (it.product.stockQuantity ?? 0);

                      return (
                        <div
                          key={it.product.id}
                          className={`p-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                            exceedsStock ? 'bg-amber-50/50' : ''
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-[200px] flex-1">
                            <img
                              src={resolveProductImageUrl(it.product.imageUrl)}
                              alt={it.product.name}
                              className="w-10 h-10 object-contain rounded-lg border border-slate-200 bg-white p-0.5 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 truncate">
                                {it.product.name}
                              </div>
                              <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 mt-0.5">
                                <span className="font-semibold text-slate-700">
                                  $ {formatARS(unitARS)} c/u
                                </span>
                                <span
                                  className={
                                    exceedsStock ? 'text-amber-700 font-bold' : 'text-slate-400'
                                  }
                                >
                                  (Stock: {it.product.stockQuantity} u.)
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white overflow-hidden">
                              <button
                                type="button"
                                onClick={() => handleQuantityChange(it.product.id, it.quantity - 1)}
                                className="px-2 py-1 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                title="Restar 1"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <input
                                type="number"
                                min={1}
                                value={it.quantity}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) => {
                                  const parsed = parseInt(e.target.value, 10);
                                  if (!Number.isNaN(parsed) && parsed >= 1) {
                                    handleQuantityChange(it.product.id, parsed);
                                  }
                                }}
                                className="w-12 text-center text-xs font-bold text-slate-900 py-1 border-x border-slate-200 focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleQuantityChange(it.product.id, it.quantity + 1)}
                                className="px-2 py-1 text-slate-600 hover:bg-slate-100 cursor-pointer"
                                title="Sumar 1"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="w-28 text-right font-black text-slate-900">
                              $ {formatARS(subARS)}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleQuantityChange(it.product.id, 0)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              title="Quitar producto"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-4 sm:px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Total del Pedido
                </div>
                <div className="text-xl font-black text-slate-900">
                  $ {formatARS(totalARS)} <span className="text-xs font-bold text-slate-500">ARS</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isSubmitting || items.length === 0}
                  onClick={() => handleSubmit(false)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-xs transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Guarda el pedido en Pedidos Recibidos sin descontar stock todavía"
                >
                  <Clock className="w-4 h-4 text-amber-600" />
                  <span>Guardar como Pendiente</span>
                </button>

                <button
                  type="button"
                  disabled={isSubmitting || items.length === 0}
                  onClick={() => handleSubmit(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Confirma el pedido y descuenta stock en la web y Google Sheets"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isSubmitting ? 'Procesando...' : 'Confirmar y Cerrar Pedido'}</span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Quantity Selection Popup Modal */}
      {pendingProductToAdd && (() => {
        const unitARS = getProductExactARS(pendingProductToAdd);
        const parsedQty = Math.max(0, parseInt(pendingQtyStr, 10) || 0);
        const alreadyInOrder =
          items.find((it) => it.product.id === pendingProductToAdd.id)?.quantity || 0;
        const projectedTotalQty = alreadyInOrder + parsedQty;
        const exceedsStock = projectedTotalQty > (pendingProductToAdd.stockQuantity ?? 0);
        const previewSubtotal = cleanFloat(unitARS * (parsedQty || 0));

        return (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fadeIn"
            onClick={(e) => {
              e.stopPropagation();
              setPendingProductToAdd(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setPendingProductToAdd(null);
              }
            }}
          >
            <form
              onSubmit={confirmAddPendingProduct}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-slate-800"
            >
              <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-2">
                <h4 className="text-sm font-black">¿Cuántas unidades querés agregar?</h4>
                <button
                  type="button"
                  onClick={() => setPendingProductToAdd(null)}
                  className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                {/* Product summary */}
                <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <img
                    src={resolveProductImageUrl(pendingProductToAdd.imageUrl)}
                    alt={pendingProductToAdd.name}
                    className="w-12 h-12 object-contain rounded-lg bg-white border border-slate-200 p-1 shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900 line-clamp-2">
                      {pendingProductToAdd.name}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-1 text-[11px]">
                      <span className="font-black text-blue-700">
                        $ {formatARS(unitARS)} c/u
                      </span>
                      <span
                        className={`font-bold ${
                          pendingProductToAdd.stockQuantity > 0
                            ? 'text-emerald-700'
                            : 'text-rose-600'
                        }`}
                      >
                        Stock: {pendingProductToAdd.stockQuantity} u.
                      </span>
                    </div>
                    {alreadyInOrder > 0 && (
                      <div className="text-[11px] text-blue-600 font-semibold mt-0.5">
                        Ya tenés {alreadyInOrder} u. en el pedido (se sumará).
                      </div>
                    )}
                  </div>
                </div>

                {/* Quantity controls */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-700 text-center">
                    Cantidad a agregar
                  </label>
                  <div className="flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        const next = Math.max(1, (parseInt(pendingQtyStr, 10) || 1) - 1);
                        setPendingQtyStr(String(next));
                      }}
                      className="w-11 h-11 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer"
                    >
                      <Minus className="w-5 h-5" />
                    </button>

                    <input
                      type="number"
                      min={1}
                      autoFocus
                      value={pendingQtyStr}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => {
                        const raw = e.target.value.replace(/[^0-9]/g, '');
                        const cleaned = raw.replace(/^0+(?=\d)/, '');
                        setPendingQtyStr(cleaned);
                      }}
                      className="w-24 h-11 text-center text-lg font-black text-slate-900 rounded-xl border-2 border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                    />

                    <button
                      type="button"
                      onClick={() => {
                        const next = (parseInt(pendingQtyStr, 10) || 0) + 1;
                        setPendingQtyStr(String(next));
                      }}
                      className="w-11 h-11 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer"
                    >
                      <Plus className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                {/* Subtotal preview & stock note */}
                <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <span className="font-semibold text-slate-600">Subtotal a sumar</span>
                  <span className="text-base font-black text-slate-900">
                    $ {formatARS(previewSubtotal)}
                  </span>
                </div>

                {exceedsStock && (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      Supera el stock disponible ({pendingProductToAdd.stockQuantity} u.). Igual podés agregarlo.
                    </span>
                  </div>
                )}
              </div>

              <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingProductToAdd(null)}
                  className="px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={parsedQty < 1}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>Agregar al Pedido</span>
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
};
