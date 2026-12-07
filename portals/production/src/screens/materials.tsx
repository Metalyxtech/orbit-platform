import Link from 'next/link';
import type { ReactNode } from 'react';
import { query } from '@orbit/core/next';
import { qualityOn } from '@orbit/core/quality';
import { addProcessCommentAction, setHoldAction } from '@orbit/core/holds-actions';
import { mainStoreItems, portalOn } from '@orbit/core/stock-bridge';
import { Chip, DataTable, DownloadMenu, EmptyState, HoldBanner, KpiStrip, pageOf, Pager, ProcessControl, StockImport, TopBar } from '@orbit/ui';
import { importOpeningStockAction, undoOpeningStockAction } from '../actions';
import { fmtDate, fmtQty, MR_FLOW, MR_STATUS, mrLabel, RECEIPT_STATUS } from '../config';
import { mr, myRole, opening, receipts, stock, type MrFilter } from '../server';
import { MrActions, MrChip, ReceiveDirectForm, StockAdjustForm, StockCostCell, StoreDocsUpload } from './MaterialsClient';
import { mrHref, PageHead, woHref } from './ui';

// Production store screens: material requests, one request, production stock and material received.

type SearchParams = Record<string, string | string[] | undefined>;
type Screen = (props: { searchParams: SearchParams }) => Promise<ReactNode>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const isId = (s: string) => /^[0-9a-f-]{36}$/.test(s);

const FILTERS: { id: MrFilter; label: string }[] = [
  { id: 'action', label: 'Waiting for me' },
  { id: 'open', label: 'Open' },
  { id: 'all', label: 'All' },
];

export const Materials: Screen = async ({ searchParams }) => {
  const filter = (FILTERS.find((f) => f.id === one(searchParams.f))?.id ?? 'open') as MrFilter;
  const { rows, me } = await query(async (tx, ctx) => ({ rows: await mr.listMrs(tx, ctx, { filter }), me: await myRole(tx, ctx) }));
  const seeFlow = ['manager', 'gm', 'admin'].includes(me);
  return (
    <>
      <TopBar crumbs={['Production', 'Material requests']}>
        <DownloadMenu kind="material-requests" />
      </TopBar>
      <div className="o-page">
        <PageHead
          title="Material requests"
          lead={
            seeFlow
              ? 'Supervisor asks → production store issues from its stock, or asks for the balance → production engineer → production manager → Purchase (main store or buying) → material arrives → issued to the work order.'
              : 'Material asked for the shop floor. The production store issues what it has; the balance is requested from Purchase and issued when it arrives.'
          }
        />
        <div className="o-row" style={{ gap: 6 }}>
          {FILTERS.map((f) => (
            <Link key={f.id} className={`o-btn small${f.id === filter ? ' primary' : ''}`} href={`/production/materials?f=${f.id}`}>
              {f.label}
            </Link>
          ))}
        </div>
        <div className="o-panel flush">
          <DataTable
            rows={rows}
            rowKey={(r) => r.id}
            empty={<EmptyState title={filter === 'action' ? 'Nothing waiting for you.' : 'No material requests yet. A supervisor raises one from a released work order.'} />}
            columns={[
              { key: 'n', header: 'Request', render: (r) => <Link href={mrHref(r.id)}><strong>{r.number}</strong></Link> },
              { key: 'w', header: 'Work order', render: (r) => <Link href={woHref(r.workOrderId)}>{r.wo} <span className="muted">{r.woTitle}</span></Link> },
              { key: 'i', header: 'Items', render: (r) => <span style={{ fontSize: 12 }}>{r.items}</span> },
              { key: 's', header: 'Status', render: (r) => <><MrChip status={r.status} plain={!seeFlow} />{r.purchaseRef && <div className="faint" style={{ fontSize: 11 }}>Purchase {r.purchaseRef}</div>}</> },
              { key: 'b', header: 'Asked by', render: (r) => r.by },
              { key: 'd', header: 'Days', num: true, render: (r) => r.days },
            ]}
          />
        </div>
      </div>
    </>
  );
};

export const MrPage: Screen = async ({ searchParams }) => {
  const id = one(searchParams.id) ?? '';
  const d = isId(id) ? await query((tx, ctx) => mr.mrDetail(tx, ctx, id)) : null;
  if (!d)
    return (
      <div className="o-page">
        <EmptyState title="Material request not found" />
      </div>
    );
  // The store keeper and supervisor see the plain track; the approval steps are for the manager, GM and admin.
  const track = MR_FLOW.filter((s) => d.seeFlow || (s !== 'engineer' && s !== 'manager') || s === d.mr.status);
  const at = track.indexOf(d.mr.status as (typeof MR_FLOW)[number]);
  const closed = ['issued', 'rejected', 'cancelled'].includes(d.mr.status);
  return (
    <>
      <TopBar crumbs={['Production', 'Material requests', d.mr.number]} />
      <div className="o-page">
        <PageHead
          title={`${d.mr.number}: material for ${d.wo.number}`}
          lead={
            <>
              <Link href={woHref(d.wo.id)}>{d.wo.title}</Link> · asked by {d.mr.by} on {fmtDate(d.mr.at)}
            </>
          }
        >
          <MrChip status={d.mr.status} plain={!d.seeFlow} />
        </PageHead>
        <ol className="p-track">
          {track.map((s, i) => (
            <li key={s} className={d.mr.status === 'issued' || (at >= 0 && i < at) ? 'done' : i === at ? 'now' : ''}>
              {s === 'store' ? 'Production store' : s === 'issued' ? 'Issued' : MR_STATUS[s].label}
            </li>
          ))}
        </ol>
        <HoldBanner thread={d.control} />
        {d.mr.returnNote && !closed && (
          <div className="o-panel" style={{ borderLeft: '4px solid var(--hivis, #d97706)' }}>
            <strong>Sent back</strong>
            <p style={{ margin: '6px 0 0' }}>“{d.mr.returnNote}”</p>
          </div>
        )}
        <div className="o-cols">
          <div className="o-stack">
            <div className="o-panel flush">
              <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
                <h2>Items</h2>
              </div>
              <table className="o-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Asked</th>
                    <th className="num">Issued</th>
                    <th className="num">In production store</th>
                    {d.purchaseUsed && <th className="num">In main store</th>}
                    <th className="num">From Purchase</th>
                    {d.seeCost && <th className="num">Cost / unit</th>}
                    {d.seeCost && <th className="num">Value</th>}
                  </tr>
                </thead>
                <tbody>
                  {d.lines.map((l, i) => (
                    <tr key={i}>
                      <td>{l.item}</td>
                      <td className="num">
                        {fmtQty(l.qty)} {l.unit}
                      </td>
                      <td className="num">{fmtQty(l.issued)}</td>
                      <td className="num">{l.left > 0 ? <Chip tone={l.available >= l.left - 1e-9 ? 'ok' : 'warn'}>{fmtQty(l.available)}</Chip> : '-'}</td>
                      {d.purchaseUsed && <td className="num">{l.left > 0 ? <Chip tone={l.inMain >= l.left - 1e-9 ? 'ok' : l.inMain > 0 ? 'warn' : 'grey'}>{fmtQty(l.inMain)}</Chip> : '-'}</td>}
                      <td className="num">{l.toBuy > 0 ? `${fmtQty(l.received)} / ${fmtQty(l.toBuy)}` : '-'}</td>
                      {d.seeCost && <td className="num">{l.unitCost == null ? <span className="faint">Not set</span> : fmtQty(l.unitCost)}</td>}
                      {d.seeCost && <td className="num">{l.unitCost == null ? '-' : fmtQty(Math.round(l.qty * l.unitCost * 100) / 100)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {d.mr.note && (
              <div className="o-panel">
                <h2>Note</h2>
                <p style={{ margin: 0 }}>{d.mr.note}</p>
              </div>
            )}
            {d.receipts.length > 0 && (
              <div className="o-panel">
                <h2>Deliveries</h2>
                {d.receipts.map((r) => (
                  <div key={r.id} className="o-row" style={{ gap: 8, justifyContent: 'space-between' }}>
                    <span>
                      <strong>{r.number}</strong> · {r.reference} · {fmtDate(r.at)}
                    </span>
                    <span className="o-row" style={{ gap: 6 }}>
                      <Chip tone={RECEIPT_STATUS[r.status].tone}>{RECEIPT_STATUS[r.status].label}</Chip>
                      {d.can.docs && <StoreDocsUpload receiptId={r.id} label="Add MTC" />}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="o-stack">
            <div className="o-panel p-action">
              <h2>{closed ? mrLabel(d.mr.status, !d.seeFlow) : `Now: ${mrLabel(d.mr.status, !d.seeFlow)}`}</h2>
              <MrActions d={d} />
            </div>
            {d.seeFlow && <ProcessControl thread={d.control} setHold={setHoldAction} comment={addProcessCommentAction} />}
            <div className="o-panel">
              <h2>{d.seeFlow ? 'Approvals' : 'Purchase'}</h2>
              <div className="p-dl">
                {d.seeFlow && (
                  <>
                    <div>
                      <span>Production engineer</span>
                      <strong>{d.mr.engineer ? `${d.mr.engineer.name}, ${fmtDate(d.mr.engineer.at)}` : '-'}</strong>
                    </div>
                    <div>
                      <span>Production manager</span>
                      <strong>{d.mr.manager ? `${d.mr.manager.name}, ${fmtDate(d.mr.manager.at)}` : '-'}</strong>
                    </div>
                  </>
                )}
                <div>
                  <span>Purchase</span>
                  <strong>
                    {d.purchase ? `${d.purchase.number}: ${d.purchase.stageLabel}${d.purchase.poNo ? ` (PO ${d.purchase.poNo})` : ''}` : d.mr.purchaseRef ?? (d.purchaseUsed ? '-' : 'Purchase portal not used')}
                  </strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
};

export const Stock: Screen = async ({ searchParams }) => {
  const d = await query(async (tx, ctx) => ({
    ...(await stock.stockList(tx, ctx)),
    me: await myRole(tx, ctx),
    purchase: await portalOn(tx, ctx.companyId, 'procurement'),
    main: await mainStoreItems(tx, ctx.companyId),
  }));
  const store = ['store', 'manager', 'admin'].includes(d.me);
  /** Material cost: entered by the store keeper, seen by the store, production manager, GM and admin. */
  const costs = ['store', 'manager', 'gm', 'admin'].includes(d.me);
  const stockValue = d.items.reduce((t, i) => t + Math.max(0, i.onHand) * (i.unitCost ?? 0), 0);
  const q = (one(searchParams.q) ?? '').trim().toLowerCase();
  const mainView = d.purchase && one(searchParams.store) === 'main';
  const match = (name: string, loc: string | null | undefined) => !q || `${name} ${loc ?? ''}`.toLowerCase().includes(q);
  const items = d.items.filter((i) => match(i.name, i.location));
  const mainItems = d.main.filter((i) => match(i.name, i.location));
  const racks = new Set(d.items.map((i) => i.location).filter(Boolean)).size;
  // Long stock lists are shown 100 at a time.
  const mainPg = pageOf(mainItems, one(searchParams.page));
  const ownPg = pageOf(items, one(searchParams.page));
  const pg = mainView ? mainPg : ownPg;
  return (
    <>
      <TopBar crumbs={['Production', 'Production store', 'Stock']}>
        <DownloadMenu kind="production-stock" />
      </TopBar>
      <div className="o-page">
        <PageHead title="Production store stock" lead="What is in the shop-floor store. Material comes in from the main store, from purchases and direct receipts (after QC); it goes out to work orders.">
          {store && (
            <Link className="o-btn" href="/production/stock/import">
              Import from Excel
            </Link>
          )}
        </PageHead>
        <KpiStrip
          items={[
            { value: String(d.items.length), label: 'Items', icon: 'box', tone: 'steel' },
            { value: String(d.items.filter((i) => i.onHand > 0).length), label: 'In stock', icon: 'check', tone: 'ok' },
            { value: String(d.items.filter((i) => i.onHand <= 0).length), label: 'Out of stock', icon: 'clock', tone: d.items.some((i) => i.onHand <= 0) ? 'hivis' : undefined },
            // Cost viewers see the stock value in place of the rack count.
            costs ? { value: fmtQty(Math.round(stockValue)), label: 'Stock value', icon: 'grid' } : { value: String(racks), label: 'Racks and bays', icon: 'grid' },
          ]}
        />
        <div className="o-row" style={{ gap: 10, flexWrap: 'wrap' }}>
          {d.purchase && (
            <nav className="o-storeswitch" aria-label="Store">
              <Link href={q ? `?q=${encodeURIComponent(q)}` : '?'} aria-current={!mainView ? 'page' : undefined}>
                <span className="o-imp-store production">Production store</span> <b>{d.items.length}</b> {d.items.length === 1 ? 'item' : 'items'}
              </Link>
              <Link href={`?store=main${q ? `&q=${encodeURIComponent(q)}` : ''}`} aria-current={mainView ? 'page' : undefined}>
                <span className="o-imp-store main">Main store</span> <b>{d.main.length}</b> {d.main.length === 1 ? 'item' : 'items'}
              </Link>
            </nav>
          )}
          <form className="o-search" role="search" style={{ marginLeft: 'auto' }}>
            {mainView && <input type="hidden" name="store" value="main" />}
            <input className="o-input" type="search" name="q" defaultValue={q} placeholder="Search item or rack" aria-label="Search stock" />
            <button className="o-btn" type="submit">
              Search
            </button>
          </form>
        </div>
        {store && !mainView && <StockAdjustForm />}
        <div className="o-panel flush">
          {mainView ? (
            <DataTable
              rows={mainPg.rows}
              rowKey={(r) => `${r.name}|${r.unit}`}
              empty={<EmptyState title={q ? `Nothing in the main store matches “${q}”.` : 'The main store is empty.'} />}
              columns={[
                { key: 'n', header: 'Item', render: (r) => <strong>{r.name}</strong> },
                { key: 'w', header: 'Where it is', render: (r) => <><span className="o-imp-store main">Main store</span>{r.location ? <span className="faint" style={{ marginLeft: 8 }}>{r.location}</span> : null}</> },
                { key: 'q', header: 'Free to issue', num: true, render: (r) => <strong>{`${fmtQty(r.available)} ${r.unit}`}</strong> },
                { key: 's', header: '', render: (r) => <Chip tone={r.available > 0 ? 'ok' : 'grey'}>{r.available > 0 ? 'Request it on a material request' : 'Out of stock'}</Chip> },
              ]}
            />
          ) : (
            <DataTable
              rows={ownPg.rows}
              rowKey={(r) => r.id}
              empty={<EmptyState title={q ? `Nothing in the production store matches “${q}”.` : 'The production store is empty. Record material received, or import opening stock.'} />}
              columns={[
                { key: 'n', header: 'Item', render: (r) => <strong>{r.name}</strong> },
                { key: 'w', header: 'Where it is', render: (r) => <><span className="o-imp-store production">Production store</span>{r.location ? <span className="faint" style={{ marginLeft: 8 }}>{r.location}</span> : null}</> },
                { key: 'q', header: 'On hand', num: true, render: (r) => <strong>{`${fmtQty(r.onHand)} ${r.unit}`}</strong> },
                ...(costs
                  ? [
                      { key: 'c', header: 'Cost / unit', num: true, render: (r: (typeof d.items)[number]) => <StockCostCell id={r.id} cost={r.unitCost} unit={r.unit} /> },
                      { key: 'v', header: 'Value', num: true, render: (r: (typeof d.items)[number]) => (r.unitCost == null ? <span className="faint">-</span> : fmtQty(Math.round(Math.max(0, r.onHand) * r.unitCost * 100) / 100)) },
                    ]
                  : []),
                { key: 's', header: '', render: (r) => <Chip tone={r.onHand > 0 ? 'ok' : 'bad'}>{r.onHand > 0 ? 'In stock' : 'Out of stock'}</Chip> },
              ]}
            />
          )}
          <Pager page={pg.page} pages={pg.pages} total={pg.total} params={{ store: mainView ? 'main' : undefined, q: q || undefined }} />
        </div>
        <div className="o-panel flush">
          <div className="o-panel-head" style={{ padding: '12px 16px 0' }}>
            <h2>Recent movements</h2>
          </div>
          <DataTable
            rows={d.moves}
            rowKey={(r) => r.id}
            empty={<EmptyState title="No movements yet." />}
            columns={[
              { key: 'a', header: 'Date', render: (r) => fmtDate(r.at) },
              { key: 'i', header: 'Item', render: (r) => r.item },
              { key: 't', header: 'Type', render: (r) => <Chip tone={r.type === 'IN' ? 'ok' : r.type === 'OUT' ? 'steel' : 'warn'}>{r.type === 'IN' ? 'In' : r.type === 'OUT' ? 'Issued' : 'Adjusted'}</Chip> },
              { key: 'q', header: 'Qty', num: true, render: (r) => `${r.qty > 0 ? '+' : ''}${fmtQty(r.qty)} ${r.unit}` },
              { key: 'b', header: 'Balance', num: true, render: (r) => fmtQty(r.balanceAfter) },
              { key: 'r', header: 'Reference', render: (r) => <span style={{ fontSize: 12 }}>{[r.reference, r.note].filter(Boolean).join(' · ')}</span> },
            ]}
          />
        </div>
      </div>
    </>
  );
};

/**
 * Opening stock from Excel. With Purchase too, opening stock is uploaded once in Purchase (its
 * Store column sends shop-floor rows here), so this page points there instead.
 */
export const StockImportPage: Screen = async () => {
  const d = await query(async (tx, ctx) => {
    const purchase = await portalOn(tx, ctx.companyId, 'procurement');
    return { purchase, batches: purchase ? [] : await opening.openingBatches(tx, ctx) };
  });
  return (
    <>
      <TopBar crumbs={['Production', 'Production store', 'Import opening stock']} />
      <div className="o-page">
        <PageHead title="Import opening stock" lead="Starting on SteelConnect360? Load what is in your shop-floor store from one Excel file." />
        {d.purchase ? (
          <div className="o-banner info">
            <strong>Your company uses Purchase, so opening stock is uploaded once, there.</strong> In the file, mark material already on the shop floor as
            &ldquo;Production store&rdquo; in the Store column and it comes into this store; the rest goes to the main store, where production requests it from.{' '}
            <Link href="/procurement/stock/import">Go to Purchase → Import opening stock</Link>
          </div>
        ) : (
          <StockImport target="production" stockHref="/production/stock" batches={d.batches} run={importOpeningStockAction} undo={undoOpeningStockAction} />
        )}
      </div>
    </>
  );
};

export const Receipts: Screen = async () => {
  const d = await query(async (tx, ctx) => ({ rows: await receipts.listReceipts(tx, ctx), me: await myRole(tx, ctx), qc: await qualityOn(tx, ctx.companyId) }));
  const store = ['store', 'manager', 'admin'].includes(d.me);
  return (
    <>
      <TopBar crumbs={['Production', 'Production store', 'Material received']} />
      <div className="o-page">
        <PageHead
          title="Material received"
          lead={`Everything that arrives at the shop floor, with its MTC / test certificates.${d.qc ? ' QC inspects each receipt before it goes into the production store stock.' : ''}`}
        >
          {store && <ReceiveDirectForm qc={d.qc} />}
        </PageHead>
        <div className="o-panel flush">
          <DataTable
            rows={d.rows}
            rowKey={(r) => r.id}
            empty={<EmptyState title="Nothing received yet." />}
            columns={[
              { key: 'n', header: 'Receipt', render: (r) => <><strong>{r.number}</strong><div className="faint" style={{ fontSize: 11 }}>{fmtDate(r.at)} · {r.by}</div></> },
              { key: 'r', header: 'Delivery note', render: (r) => <>{r.reference}{r.supplier && <div className="faint" style={{ fontSize: 11 }}>{r.supplier}</div>}{r.fromPurchase && <div className="faint" style={{ fontSize: 11 }}>Bought by Purchase</div>}</> },
              { key: 'i', header: 'Items', render: (r) => <span style={{ fontSize: 12 }}>{r.items}</span> },
              { key: 's', header: 'Status', render: (r) => <Chip tone={RECEIPT_STATUS[r.status].tone}>{RECEIPT_STATUS[r.status].label}</Chip> },
              {
                key: 'f',
                header: 'MTC / documents',
                render: (r) => (
                  <div className="o-stack" style={{ gap: 2, fontSize: 12 }}>
                    {r.files.map((f) => (
                      <a key={f.id} href={`/api/production-receipt-files/${f.id}`} target="_blank" rel="noreferrer">
                        {f.name}
                      </a>
                    ))}
                    {store && <StoreDocsUpload receiptId={r.id} label={r.files.length ? 'Add more' : 'Upload MTC'} />}
                  </div>
                ),
              },
            ]}
          />
        </div>
      </div>
    </>
  );
};
