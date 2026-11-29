'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { useItems } from '@/lib/data';
import { useToast } from '@/lib/ui';
import { money, isOilCategory } from '@/lib/helpers';
import { adjustStock, createItem, deleteItem, updateItem } from '@/lib/actions';
import Modal from '@/components/Modal';
import Pagination from '@/components/Pagination';
import { useUserRole } from "@/lib/useUserRole";

const PAGE_SIZE = 20;
const EMPTY = {
  name: '',
  category: 'Spare Parts',
  unitType: 'Liters',
  capacity: '',
  vehicleType: '',
  barcode: '',
  price: '',
  costPrice: '',
  stockQty: '',
  reorderLevel: '',
  notes: '',
};

export default function InventoryPage() {
  const { role, loading } = useUserRole();
  const { items, allItems } = useItems();
  const toast = useToast();
  const [localItems, setLocalItems] = useState([]);
  const [search, setSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [form, setForm] = useState(null);          // null = closed; otherwise {id?, ...fields}
  const [stockFor, setStockFor] = useState(null);
  const [stock, setStock] = useState({ change: '', reason: '' });
  const [barcodeFor, setBarcodeFor] = useState(null);
  const [barcodeScale, setBarcodeScale] = useState(1); // 0.6 = Small, 1 = Medium, 1.4 = Large
  const [labelCopies, setLabelCopies] = useState('1');
  const svgRef = useRef(null);

  // Manager හෝ Admin ද යන්න පරීක්ෂා කරන Condition එක
  const isManager = role === 'manager' || role === 'ADMIN';

  // FIX 1: Firestore Data සහ Local Stock Changes එකිනෙක Merge කර Table එකට පෙන්වීම
  const activeItems = useMemo(() => {
    const baseItems = (items && items.length > 0) ? items : localItems;
    return baseItems.map((it) => {
      const localOverride = localItems.find((l) => l.id === it.id);
      return localOverride ? { ...it, stockQty: localOverride.stockQty } : it;
    });
  }, [items, localItems]);

  const filtered = useMemo(() => {
    const v = search.trim().toLowerCase();
    if (!v) return activeItems;
    return activeItems.filter((i) =>
      [i.name, i.barcode, i.vehicleType, i.category].some((x) => (x || '').toLowerCase().includes(v)));
  }, [activeItems, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safeCurrentPage = Math.min(currentPage, totalPages);

  const paginatedItems = useMemo(() => {
    const start = (safeCurrentPage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safeCurrentPage]);

  // Draw the barcode whenever the barcode modal opens or scale changes
  useEffect(() => {
    if (barcodeFor && svgRef.current) {
      // barHeight scales between 30px (small) and 80px (large) based on barcodeScale
      const barH = Math.round(30 + barcodeScale * 35);
      JsBarcode(svgRef.current, barcodeFor.barcode, {
        format: 'CODE128',
        displayValue: false,   // We render the code text ourselves below the SVG
        height: barH,
        margin: 2,
        width: Math.max(1, Math.round(barcodeScale * 1.8)),
      });
    }
  }, [barcodeFor, barcodeScale]);

  const setF = (k) => (e) => setForm({ ...form, [k]: e.target.value });

async function save() {
  // 1. Mandatory Fields පරීක්ෂා කිරීම (Validation)
  if (!form.name.trim()) {
    return toast('Please enter an Item Name', 'error');
  }

  if (form.price === '' || form.price === null || isNaN(Number(form.price))) {
    return toast('Please enter a valid Selling Price', 'error');
  }

  // අලුතින් Item එකක් Add කරද්දී පමණක් Opening Stock Qty එක අනිවාර්ය කරයි
  if (!form.id && (form.stockQty === '' || form.stockQty === null || isNaN(Number(form.stockQty)))) {
    return toast('Please enter an Opening Stock Quantity', 'error');
  }

  const isOil = form.category === 'Oil' || form.category === 'Lubricants';

  try {
    if (form.id) {
      if (!form.id.startsWith('mock-')) {
        try {
          await updateItem(form.id, form);
        } catch (err) {
          console.warn('Backend updateItem error, syncing local state:', err);
        }
      }
      setLocalItems((prev) =>
        prev.map((i) =>
          i.id === form.id
            ? {
                ...i,
                name: form.name.trim(),
                category: form.category || 'Spare Parts',
                unitType: isOil ? (form.unitType || 'Liters') : '',
                capacity: isOil ? (form.capacity || '').trim() : '',
                vehicleType: (form.vehicleType || '').trim(),
                price: Number(form.price) || 0,
                costPrice: Number(form.costPrice) || 0,
                reorderLevel: Number(form.reorderLevel) || 5,
                notes: (form.notes || '').trim(),
              }
            : i
        )
      );
      toast('Item updated', 'success');
    } else {
      let newBarcode = form.barcode?.trim();
      if (!newBarcode) {
        const maxNum = (activeItems || []).reduce((max, it) => {
          const m = (it.barcode || '').match(/^SP(\d+)$/);
          return m ? Math.max(max, parseInt(m[1], 10)) : max;
        }, 0);
        newBarcode = `SP${String(maxNum + 1).padStart(5, '0')}`;
      }
      const newItem = {
        id: `item-${Date.now()}`,
        name: form.name.trim(),
        category: form.category || 'Spare Parts',
        unitType: isOil ? (form.unitType || 'Liters') : '',
        capacity: isOil ? (form.capacity || '').trim() : '',
        barcode: newBarcode,
        vehicleType: (form.vehicleType || '').trim(),
        price: Number(form.price) || 0,
        costPrice: Number(form.costPrice) || 0,
        stockQty: Math.trunc(Number(form.stockQty) || 0),
        reorderLevel: Number(form.reorderLevel) || 5,
        notes: (form.notes || '').trim(),
        isActive: true,
        createdAt: new Date().toISOString(),
      };

      try {
        await createItem(allItems, form);
      } catch (err) {
        console.warn('Backend createItem error, syncing local state:', err);
      }
      setLocalItems((prev) => [newItem, ...prev]);
      toast('Item added', 'success');
    }
    setForm(null);
  } catch (e) {
    toast(e.message, 'error');
  }
}

  async function remove(item) {
    if (!confirm(`Remove "${item.name}" from inventory?`)) return;
    try {
      if (!item.id.startsWith('mock-') && !item.id.startsWith('item-')) {
        try {
          await deleteItem(item.id);
        } catch (err) {
          console.warn('Backend deleteItem error, syncing local state:', err);
        }
      }
      setLocalItems((prev) => prev.filter((i) => i.id !== item.id));
      toast('Item removed', 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
  }

  // FIX 2: Stock Update කළ විට Table එක සජීවීව Update වන සේ සැකසීම
  async function submitStock() {
    const change = parseInt(stock.change, 10);
    if (isNaN(change) || change === 0) return toast('Enter a valid quantity (+10 or -2)', 'error');
    if (stockFor.stockQty + change < 0) return toast('Stock cannot go below 0', 'error');

    try {
          await adjustStock(stockFor, change, stock.reason);
          const newQty = Math.max(0, Number(stockFor.stockQty) + change);

      setLocalItems((prev) => {
        const exists = prev.some((i) => i.id === stockFor.id);
        if (exists) {
          return prev.map((i) =>
            i.id === stockFor.id ? { ...i, stockQty: newQty } : i
          );
        }
        return [...prev, { ...stockFor, stockQty: newQty }];
      });

      toast('Stock updated successfully', 'success');
      setStockFor(null);
    } catch (e) {
      toast(e.message, 'error');
    }
  }


  // Barcode Print Function — landscape thermal label (80mm wide × 50mm tall)
  // Prints only: product name → barcode bars → barcode number. No price.
  function printBarcode() {
    if (!svgRef.current) return;

    const copies = Math.max(1, Math.min(100, parseInt(labelCopies, 10) || 1));

    // Clone the preview SVG (bars only, no text) and strip inline sizing
    const rawSvg = svgRef.current.cloneNode(true);
    rawSvg.removeAttribute('width');
    rawSvg.removeAttribute('height');
    rawSvg.style.cssText = '';
    const svgHTML = rawSvg.outerHTML;

    const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const name  = esc(barcodeFor?.name    || '');
    const code  = esc(barcodeFor?.barcode || '');

    // Scale controls how tall the barcode bars are (height is now limited — only 50mm tall)
    // 0.6→small (16mm bars), 1.0→medium (22mm bars), 1.4→large (28mm bars)
    const barsMaxMm = Math.round(10 + barcodeScale * 12);

    // Each label: name tightly above bars, code tightly below — no price
    const label = `
<div class="lbl">
  <div class="lname">${name}</div>
  <div class="bars"><div class="svg-wrap">${svgHTML}</div></div>
  <div class="code">${code}</div>
</div>`;

    const w = window.open('', '_blank');
    if (!w) {
      alert('Please allow pop-ups for this website in your browser settings to print barcode labels.');
      return;
    }

    w.document.write(`<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Label — ${name}</title>
<style>
  /* Landscape 80mm wide × 50mm tall — matches the physical sticker roll */
  @page { size: 80mm 50mm; margin: 0; }
  *, *::before, *::after { margin: 0; padding: 0; box-sizing: border-box; }
  html, body {
    width: 80mm;
    background: #fff;
    font-family: Arial, Helvetica, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  /* Exact label size — overflow: hidden prevents any bleed onto the next sticker */
  .lbl {
    width: 80mm;
    height: 50mm;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 2mm 3mm;
    text-align: center;
    page-break-after: always;
    break-after: page;
  }
  .lbl:last-child { page-break-after: auto; break-after: auto; }
  /* Name sits immediately above the bars — just 1mm gap */
  .lname {
    font-size: 3.6mm;
    font-weight: 700;
    line-height: 1.2;
    max-width: 74mm;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    margin-bottom: 1mm;
  }
  /* Bars fill the width of the label */
  .svg-wrap {
    width: 74mm;
    display: block;
    line-height: 0;
  }
  .svg-wrap svg {
    display: block;
    width: 100%;
    height: auto;
    max-height: ${barsMaxMm}mm;
  }
  /* Code number sits immediately below bars — just 0.8mm gap */
  .code {
    font-size: 2.8mm;
    font-weight: 600;
    letter-spacing: 0.3mm;
    margin-top: 0.8mm;
  }
</style>
</head>
<body>
${Array(copies).fill(label).join('')}
<script>
  window.onload = function () {
    window.onafterprint = function () { window.close(); };
    window.focus();
    window.print();
  };
<\/script>
</body>
</html>`);
    w.document.close();
  }

  if (loading) return <div style={{ padding: 20 }}>Loading Inventory...</div>;

  return (
    <>
      {/* Inventory Header with top right action button */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16, marginBottom: 8 }}>
        <div>
          <h1 className="page-title">Inventory</h1>
          <p className="page-sub" style={{ marginBottom: 16 }}>
            Manage your product categories, prices, stock levels and barcodes
          </p>
        </div>
        
        {/* Manager/Admin සඳහා පමණක් Add New Item Button එක පෙන්වයි */}
        {isManager && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setForm({ ...EMPTY })}
          >
            + Add New Item
          </button>
        )}
      </div>

      {/* Toolbar with Search Bar */}
      <div className="toolbar">
        <input
          type="text"
          className="search-box"
          placeholder="Search by name, barcode or vehicle type..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setCurrentPage(1);
          }}
        />
      </div>

      {/* Inventory Table */}
      <div className="card" style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th>Category</th>
              <th>Barcode</th>
              <th>Vehicle</th>
              <th>Price</th>
              <th>Stock</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {paginatedItems.map((item) => {
              const low = item.stockQty <= item.reorderLevel;
              const isOil = isOilCategory(item.category, item.name);
              const unitLabel = isOil ? (item.unitType || 'Liters') : '';
              return (
                <tr key={item.id}>
                  <td>
                    <strong>{item.name}</strong>
                    {isOil && item.capacity && (
                      <span style={{ marginLeft: 6, fontSize: 11, background: '#eef3ef', color: 'var(--green)', padding: '1px 6px', borderRadius: 4, fontWeight: 600 }}>
                        {item.capacity}
                      </span>
                    )}
                    {item.notes && <div className="cart-item-sub">{item.notes}</div>}
                  </td>
                  <td>
                    <span style={{ fontSize: 12, color: 'var(--muted)', background: '#f2f0ea', padding: '2px 7px', borderRadius: 12 }}>
                      {item.category || (isOil ? 'Oil' : 'Spare Parts')}
                    </span>
                  </td>
                  <td><span className="barcode-tag">{item.barcode}</span></td>
                  <td>{item.vehicleType || '—'}</td>
                  <td>{money(item.price)}</td>
                  <td>
                    <span className={`badge ${low ? 'badge-red' : 'badge-green'}`}>
                      {item.stockQty}{unitLabel ? ` ${unitLabel}` : ''}
                    </span>
                  </td>
                  <td>
                    {low ? (
                      <span className="badge badge-amber">Low Stock</span>
                    ) : (
                      <span className="badge badge-gray">OK</span>
                    )}
                  </td>
                  <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                    <div style={{ display: 'inline-flex', gap: '6px', alignItems: 'center' }}>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => setBarcodeFor(item)}
                      >
                        Barcode
                      </button>

                      {isManager && (
                        <>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => {
                              setStockFor(item);
                              setStock({ change: '', reason: '' });
                            }}
                          >
                            Stock
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => {
                              const itemIsOil = isOilCategory(item.category, item.name);
                              setForm({
                                id: item.id,
                                name: item.name,
                                category: item.category || (itemIsOil ? 'Oil' : 'Spare Parts'),
                                unitType: item.unitType || (itemIsOil ? 'Liters' : ''),
                                capacity: item.capacity || '',
                                vehicleType: item.vehicleType || '',
                                barcode: item.barcode,
                                price: item.price,
                                costPrice: item.costPrice,
                                stockQty: item.stockQty,
                                reorderLevel: item.reorderLevel,
                                notes: item.notes || '',
                              });
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-danger"
                            onClick={() => remove(item)}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {filtered.length === 0 && (
          <div className="empty-state">
            {activeItems.length === 0
              ? 'No items yet.'
              : 'No items match your search.'}
          </div>
        )}

        <Pagination
          currentPage={safeCurrentPage}
          totalItems={filtered.length}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
        />
      </div>

      {/* Add / Edit Modal */}
      <Modal open={!!form} onClose={() => setForm(null)}>
        {form && (
          <>
            <h2>{form.id ? 'Edit Item' : 'Add New Item'}</h2>
            
            <div className="grid-2">
              <div className="field">
                <label>Category</label>
                <select
                  value={form.category || 'Spare Parts'}
                  onChange={(e) => {
                    const cat = e.target.value;
                    const isOil = cat === 'Oil' || cat === 'Lubricants';
                    setForm({
                      ...form,
                      category: cat,
                      unitType: isOil ? (form.unitType || 'Liters') : '',
                      capacity: isOil ? (form.capacity || '') : '',
                    });
                  }}
                >
                  <option value="Spare Parts">Spare Parts</option>
                  <option value="Oil">Oil</option>
                  <option value="Lubricants">Lubricants</option>
                  <option value="Accessories">Accessories</option>
                  <option value="Electrical">Electrical</option>
                  <option value="Tires & Tubes">Tires & Tubes</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div className="field">
                <label>Item Name</label>
                <input
                  type="text"
                  placeholder="e.g. Engine Oil 20W-50 / Signal Light"
                  value={form.name}
                  onChange={setF('name')}
                />
              </div>
            </div>

            {(form.category === 'Oil' || form.category === 'Lubricants') && (
              <div
                className="grid-2"
                style={{
                  background: '#f8faf9',
                  padding: '12px 14px',
                  borderRadius: 8,
                  border: '1px solid #dbe7df',
                  marginBottom: 14,
                }}
              >
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Unit Type</label>
                  <select
                    value={form.unitType || 'Liters'}
                    onChange={setF('unitType')}
                  >
                    <option value="Liters">Liters</option>
                    <option value="Bottles">Bottles</option>
                    <option value="Ml">Ml</option>
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Capacity per Unit</label>
                  <input
                    type="text"
                    placeholder="e.g. 1L, 4L, 800ml"
                    value={form.capacity || ''}
                    onChange={setF('capacity')}
                  />
                </div>
              </div>
            )}

            <div className="grid-2">
              <div className="field">
                <label>Vehicle Type</label>
                <input
                  type="text"
                  placeholder="e.g. Tuk Tuk, Bike, Bus"
                  value={form.vehicleType}
                  onChange={setF('vehicleType')}
                />
              </div>
              <div className="field">
                <label>Barcode {!form.id && <span style={{ fontWeight: 400 }}>(blank = auto)</span>}</label>
                <input
                  type="text"
                  placeholder="Auto"
                  value={form.barcode}
                  onChange={setF('barcode')}
                  disabled={!!form.id}
                />
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Selling Price (Rs.)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="0.00"
                  value={form.price}
                  onChange={(e) => {
                    const val = e.target.value.replace(/-/g, '');
                    setForm({ ...form, price: val });
                  }}
                />
              </div>
              <div className="field">
                <label>Cost Price (Rs.)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="0.00"
                  value={form.costPrice}
                  onChange={(e) => {
                    const val = e.target.value.replace(/-/g, '');
                    setForm({ ...form, costPrice: val });
                  }}
                />
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>
                  {form.id
                    ? `Current Stock ${form.category === 'Oil' || form.category === 'Lubricants' ? `(${form.unitType || 'Liters'})` : '(use “Stock” to change)'}`
                    : `Opening Stock Qty ${form.category === 'Oil' || form.category === 'Lubricants' ? `(${form.unitType || 'Liters'})` : ''}`}
                </label>
                <input
                  type="number"
                  min="0"
                  placeholder="0"
                  value={form.stockQty}
                  onChange={(e) => {
               // Minus (-) ලකුණු සහ අකුරු ඉවත් කර ධන අංක පමණක් ඉතිරි කරයි
                  const val = e.target.value.replace(/-/g, '');
                  setForm({ ...form, stockQty: val });
                }}
                disabled={!!form.id}
                />
              </div>
              <div className="field">
                <label>Reorder Level</label>
                <input
                  type="number"
                  min="0"
                  placeholder="5"
                  value={form.reorderLevel}
                  onChange={(e) => {
                    const val = e.target.value.replace(/-/g, '');
                    setForm({ ...form, reorderLevel: val });
                  }}
                />
              </div>
            </div>

            <div className="field">
              <label>Notes (optional)</label>
              <input
                type="text"
                placeholder="e.g. supplier, part number"
                value={form.notes}
                onChange={setF('notes')}
              />
            </div>

            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={save}>Save Item</button>
            </div>
          </>
        )}
      </Modal>

      {/* Stock Adjust Modal */}
      <Modal open={!!stockFor} onClose={() => setStockFor(null)} width={360}>
        {stockFor && (
          <>
            <h2>Adjust Stock</h2>
            <p style={{ fontSize: 13.5, color: 'var(--muted)', marginTop: -10 }}>
              {stockFor.name} — current stock: {stockFor.stockQty}
              {isOilCategory(stockFor.category, stockFor.name) ? ` ${stockFor.unitType || 'Liters'}` : ''}
            </p>
            <div className="field">
              <label>
                Add (+) or Remove (-) Quantity {isOilCategory(stockFor.category, stockFor.name) ? `(${stockFor.unitType || 'Liters'})` : ''}
              </label>
              <input
                type="number"
                placeholder="e.g. 10 or -2"
                value={stock.change}
                onChange={(e) => setStock({ ...stock, change: e.target.value })}
                autoFocus
              />
            </div>
            <div className="field">
              <label>Reason</label>
              <input
                type="text"
                placeholder="e.g. New delivery, damaged item"
                value={stock.reason}
                onChange={(e) => setStock({ ...stock, reason: e.target.value })}
              />
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStockFor(null)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={submitStock}>Update Stock</button>
            </div>
          </>
        )}
      </Modal>

      {/* Barcode Label Modal */}
      <Modal open={!!barcodeFor} onClose={() => setBarcodeFor(null)} width={360} align="center">
        {barcodeFor && (
          <>
            <h2 style={{ marginBottom: 10 }}>{barcodeFor.name}</h2>

            {/* Live label preview — mirrors exactly what will be printed */}
            <div style={{
              border: '1px solid var(--line)', borderRadius: 8,
              background: '#fff', padding: '10px 10px 6px',
              display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
            }}>
              {/* Product name tight above bars */}
              <div style={{ fontSize: 12, fontWeight: 700, textAlign: 'center',
                            maxWidth: '100%', overflow: 'hidden', whiteSpace: 'nowrap',
                            textOverflow: 'ellipsis' }}>
                {barcodeFor.name}
              </div>
              {/* Bars-only SVG */}
              <svg ref={svgRef} style={{ display: 'block', width: '100%', height: 'auto' }} />
              {/* Barcode number tight below bars */}
              <div style={{ fontSize: 10, fontWeight: 600, letterSpacing: 1, marginTop: 1 }}>
                {barcodeFor.barcode}
              </div>
            </div>

            {/* Size presets + fine slider */}
            <div style={{ marginTop: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between',
                            alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 12, fontWeight: 600 }}>Barcode size</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  {[['S', 0.6], ['M', 1.0], ['L', 1.4]].map(([label, val]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setBarcodeScale(val)}
                      style={{
                        padding: '2px 10px', fontSize: 12, borderRadius: 5, cursor: 'pointer',
                        border: '1px solid var(--line)',
                        background: Math.abs(barcodeScale - val) < 0.05 ? 'var(--accent)' : '#f4f2ec',
                        color:      Math.abs(barcodeScale - val) < 0.05 ? '#fff' : 'inherit',
                        fontWeight: 600,
                      }}
                    >{label}</button>
                  ))}
                </div>
              </div>
              <input
                type="range" min="0.4" max="1.6" step="0.05"
                value={barcodeScale}
                onChange={(e) => setBarcodeScale(parseFloat(e.target.value))}
                style={{ width: '100%', accentColor: 'var(--accent)' }}
              />
            </div>

            {/* Copies input */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
              <label style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>Copies</label>
              <input
                type="number" min="1" max="100"
                value={labelCopies}
                onChange={(e) => setLabelCopies(e.target.value)}
                style={{ width: 70, textAlign: 'center' }}
              />
              <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                label{labelCopies !== '1' ? 's' : ''}
              </span>
            </div>

            <p style={{ fontSize: 11, color: 'var(--muted)', marginTop: 8, textAlign: 'left' }}>
              Set Margins → <strong>None</strong> and Scale → <strong>100%</strong> in the print dialog.
            </p>

            <div className="modal-actions" style={{ justifyContent: 'center', marginTop: 10 }}>
              <button type="button" className="btn btn-secondary" onClick={() => setBarcodeFor(null)}>Close</button>
              <button type="button" className="btn btn-primary" onClick={printBarcode}>🖨 Print</button>
            </div>
          </>
        )}
      </Modal>
    </>
  );
}