import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useStoreOwnerUid, useStorePermission } from '@/contexts/StoreContext';
import { Sale } from '@/types';
import { collection, query, where, onSnapshot, doc, updateDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { CheckCircle2, Timer, Clock, ArrowDown, ArrowUp } from 'lucide-react';
import { ListSkeleton } from '@/components/ui/Skeleton';
import {
	fetchRedactedDispatchOrders,
	onStoreSalesChanged,
	updateRedactedDispatch,
} from '@/lib/employees/storeDataClient';

interface DispatchViewProps {
	storeId: string;
}

export const DispatchView: React.FC<DispatchViewProps> = ({ storeId }) => {
	const { user } = useAuth();
	const ownerUid = useStoreOwnerUid();
	const canSeeProfit = useStorePermission('reportsProfit');
	const [orders, setOrders] = useState<Sale[]>([]);
	const [loading, setLoading] = useState(true);
	const [updatingId, setUpdatingId] = useState<string | null>(null);
	const [bulkAction, setBulkAction] = useState<'prepare' | 'serve' | null>(null);
	const [sortOrder, setSortOrder] = useState<'oldest' | 'newest'>('oldest');

	const loadRedactedOrders = useCallback(async () => {
		if (!ownerUid || !storeId) return;
		try {
			const data = await fetchRedactedDispatchOrders(storeId, ownerUid);
			setOrders(data);
		} catch (e) {
			console.error('❌ Chyba při načítání objednávek výdeje:', e);
		} finally {
			setLoading(false);
		}
	}, [ownerUid, storeId]);

	useEffect(() => {
		if (!user || !ownerUid || !storeId) return;

		if (!canSeeProfit) {
			setLoading(true);
			void loadRedactedOrders();
			const unsubEvent = onStoreSalesChanged(storeId, () => void loadRedactedOrders());
			const onVisible = () => {
				if (document.visibilityState === 'visible') void loadRedactedOrders();
			};
			const timer = window.setInterval(() => {
				if (document.visibilityState === 'visible') void loadRedactedOrders();
			}, 4000);
			document.addEventListener('visibilitychange', onVisible);
			return () => {
				unsubEvent();
				window.clearInterval(timer);
				document.removeEventListener('visibilitychange', onVisible);
			};
		}

		const salesRef = collection(db, 'users', ownerUid, 'stores', storeId, 'sales');
		const q = query(salesRef, where('served', '!=', true));

		const unsubscribe = onSnapshot(q, (snapshot) => {
			const data = snapshot.docs
				.map((d) => ({ id: d.id, ...d.data() })) as Sale[];
			// Řazení na klientu podle createdAt ASC, aby nebyl potřeba index
			const sorted = data.sort((a, b) => {
				const aDate: any = (a as any).createdAt;
				const bDate: any = (b as any).createdAt;
				const aTime = aDate?.toDate ? aDate.toDate().getTime() : new Date(aDate || 0).getTime();
				const bTime = bDate?.toDate ? bDate.toDate().getTime() : new Date(bDate || 0).getTime();
				return aTime - bTime;
			});
			setOrders(sorted);
			setLoading(false);
		});

		return unsubscribe;
	}, [user, ownerUid, storeId, canSeeProfit, loadRedactedOrders]);

	const markPrepared = async (saleId: string) => {
		if (!user || !ownerUid) return;
		setUpdatingId(saleId);
		try {
			if (!canSeeProfit) {
				await updateRedactedDispatch(storeId, ownerUid, 'prepare', [saleId]);
				await loadRedactedOrders();
				return;
			}
			await updateDoc(doc(db, 'users', ownerUid, 'stores', storeId, 'sales', saleId), {
				prepared: true,
				preparedAt: new Date(),
			});
		} finally {
			setUpdatingId(null);
		}
	};

	const markServed = async (saleId: string) => {
		if (!user || !ownerUid) return;
		setUpdatingId(saleId);
		try {
			if (!canSeeProfit) {
				await updateRedactedDispatch(storeId, ownerUid, 'serve', [saleId]);
				await loadRedactedOrders();
				return;
			}
			await updateDoc(doc(db, 'users', ownerUid, 'stores', storeId, 'sales', saleId), {
				served: true,
				servedAt: new Date(),
			});
		} finally {
			setUpdatingId(null);
		}
	};

	const markAllPrepared = async () => {
		if (!user || !ownerUid) return;
		const waitingOrders = orders.filter((o) => !o.prepared && !o.served);
		if (waitingOrders.length === 0) return;

		setBulkAction('prepare');
		try {
			if (!canSeeProfit) {
				await updateRedactedDispatch(storeId, ownerUid, 'prepare', waitingOrders.map((o) => o.id));
				await loadRedactedOrders();
				return;
			}
			await Promise.all(
				waitingOrders.map((order) =>
					updateDoc(doc(db, 'users', ownerUid, 'stores', storeId, 'sales', order.id), {
						prepared: true,
						preparedAt: new Date(),
					})
				)
			);
		} finally {
			setBulkAction(null);
		}
	};

	const markAllServed = async () => {
		if (!user || !ownerUid) return;
		const queuedOrders = orders.filter((o) => !o.served);
		if (queuedOrders.length === 0) return;

		setBulkAction('serve');
		try {
			if (!canSeeProfit) {
				await updateRedactedDispatch(storeId, ownerUid, 'serve', queuedOrders.map((o) => o.id));
				await loadRedactedOrders();
				return;
			}
			await Promise.all(
				queuedOrders.map((order) =>
					updateDoc(doc(db, 'users', ownerUid, 'stores', storeId, 'sales', order.id), {
						prepared: true,
						preparedAt: (order as any).preparedAt || new Date(),
						served: true,
						servedAt: new Date(),
					})
				)
			);
		} finally {
			setBulkAction(null);
		}
	};

	if (loading) {
		return <ListSkeleton label="Načítám objednávky" />;
	}

	const visibleOrders = sortOrder === 'oldest' ? orders : [...orders].reverse();

	return (
		<div className="space-y-6">
			<div data-tour="vydej" className="flex items-center justify-between">
				<h2 className="text-2xl font-bold text-gray-900 dark:text-white">Objednávky</h2>
				<div className="text-sm text-gray-500 dark:text-gray-400">
					Připravené: {orders.filter(o => o.prepared && !o.served).length} | 
					Čekající: {orders.filter(o => !o.prepared && !o.served).length}
				</div>
			</div>

			{orders.length > 0 && (
				<div className="grid grid-cols-2 items-stretch gap-2 sm:flex sm:items-center sm:justify-between sm:gap-4">
					<div className="grid min-w-0 grid-cols-2 gap-2 sm:flex sm:gap-3">
						<button
							onClick={markAllPrepared}
							disabled={bulkAction !== null || orders.every((o) => o.prepared || o.served)}
							aria-label={bulkAction === 'prepare' ? 'Připravuji všechny objednávky' : 'Připravit všechny objednávky'}
							className="inline-flex h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl bg-orange-600 px-1 py-2 text-xs font-medium text-white transition-colors hover:bg-orange-700 disabled:cursor-not-allowed disabled:bg-orange-300 sm:h-auto sm:flex-row sm:gap-0 sm:rounded-lg sm:px-4 sm:py-2.5 sm:text-base"
						>
							<Clock className="h-5 w-5 flex-shrink-0 sm:mr-2" />
							<span className="sm:hidden">{bulkAction === 'prepare' ? 'Pracuji…' : 'Připravit'}</span>
							<span className="hidden sm:inline">{bulkAction === 'prepare' ? 'Připravuji vše…' : 'Připravit vše'}</span>
						</button>
						<button
							onClick={markAllServed}
							disabled={bulkAction !== null || orders.every((o) => o.served)}
							aria-label={bulkAction === 'serve' ? 'Vydávám všechny objednávky' : 'Vydat všechny objednávky'}
							className="inline-flex h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl bg-green-600 px-1 py-2 text-xs font-medium text-white transition-colors hover:bg-green-700 disabled:cursor-not-allowed disabled:bg-green-300 sm:h-auto sm:flex-row sm:gap-0 sm:rounded-lg sm:px-4 sm:py-2.5 sm:text-base"
						>
							<CheckCircle2 className="h-5 w-5 flex-shrink-0 sm:mr-2" />
							<span className="sm:hidden">{bulkAction === 'serve' ? 'Pracuji…' : 'Vydat'}</span>
							<span className="hidden sm:inline">{bulkAction === 'serve' ? 'Vydávám vše…' : 'Vydat vše'}</span>
						</button>
					</div>

					<div
						className="grid min-w-0 grid-cols-2 items-stretch rounded-xl border border-gray-200 bg-gray-100 p-1 dark:border-gray-700 dark:bg-gray-900/60 sm:inline-flex sm:self-auto sm:items-center"
						role="group"
						aria-label="Řazení objednávek"
					>
						<button
							type="button"
							onClick={() => setSortOrder('oldest')}
							aria-pressed={sortOrder === 'oldest'}
							className={`inline-flex h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-xs font-medium transition-all sm:h-auto sm:flex-row sm:gap-1.5 sm:px-3 sm:py-2 sm:text-sm ${
								sortOrder === 'oldest'
									? 'bg-white dark:bg-gray-700 text-brand-600 dark:text-brand-400 shadow-sm'
									: 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
							}`}
						>
							<ArrowUp className="h-4 w-4" />
							<span className="sm:hidden">Starší</span>
							<span className="hidden sm:inline">Nejstarší</span>
						</button>
						<button
							type="button"
							onClick={() => setSortOrder('newest')}
							aria-pressed={sortOrder === 'newest'}
							className={`inline-flex h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-xs font-medium transition-all sm:h-auto sm:flex-row sm:gap-1.5 sm:px-3 sm:py-2 sm:text-sm ${
								sortOrder === 'newest'
									? 'bg-white dark:bg-gray-700 text-brand-600 dark:text-brand-400 shadow-sm'
									: 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
							}`}
						>
							<ArrowDown className="h-4 w-4" />
							<span className="sm:hidden">Novější</span>
							<span className="hidden sm:inline">Nejnovější</span>
						</button>
					</div>
				</div>
			)}

			{orders.length === 0 ? (
				<div className="text-center py-12">
					<Timer className="h-16 w-16 text-gray-400 mx-auto mb-4" />
					<h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">Žádné objednávky</h3>
					<p className="text-gray-600 dark:text-gray-400">Nové objednávky se zde zobrazí automaticky</p>
				</div>
			) : (
				<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
					{visibleOrders.map((order) => {
						const isPrepared = order.prepared && !order.served;
						const isWaiting = !order.prepared && !order.served;
						
						return (
							<div key={order.id} className={`bg-white dark:bg-gray-800 rounded-xl border p-5 ${
								isPrepared 
									? 'border-orange-200 dark:border-orange-700 bg-orange-50 dark:bg-orange-900/20' 
									: 'border-gray-200 dark:border-gray-700'
							}`}>
								<div className="flex items-center justify-between mb-3">
									<div className="text-sm text-gray-500 dark:text-gray-400">{order.documentId || `#${order.id.slice(-6)}`}</div>
									<div className="text-lg font-bold text-gray-900 dark:text-white">
										{order.currency === 'EUR' ? `${order.totalAmount.toFixed(2)} €` : `${order.totalAmount} Kč`}
									</div>
								</div>
					<div className="space-y-1 mb-4">
						{order.customerName && (
							<div className="mb-2">
								<span className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">Jméno</span>
								<div className="text-lg font-semibold text-gray-900 dark:text-white">{order.customerName}</div>
							</div>
						)}
						<div className="mb-1">
							<span className="text-xs uppercase tracking-wide text-gray-500 dark:text-gray-400">Položky</span>
						</div>
                    {order.items
                      .filter((i: any) => !i.parentItemId)
                      .map((item: any, idx: number) => {
                        const children = (order.items as any[]).filter((c: any) => c.parentItemId === item.itemId);
                        return (
                          <div key={idx} className="mb-1">
                            <div className="flex justify-between items-baseline">
                              <span className="text-gray-900 dark:text-white text-lg md:text-xl font-semibold tracking-tight">{item.productName}</span>
                              <span className="text-sm font-medium text-gray-900 dark:text-white">× {item.quantity}</span>
                            </div>
                            {children.length > 0 && (
                              <div className="mt-1 pl-3 border-l border-gray-300 dark:border-gray-600 space-y-0.5">
                                {children.map((ch, cidx) => (
                                  <div key={cidx} className="flex justify-between text-sm text-gray-800 dark:text-gray-200">
                                    <span>+ {ch.productName}</span>
                                    <span>× {ch.quantity}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
								</div>
								
								{isWaiting && (
									<button
										onClick={() => markPrepared(order.id)}
										disabled={updatingId === order.id}
										className="w-full inline-flex items-center justify-center bg-orange-600 hover:bg-orange-700 text-white font-medium py-2.5 rounded-lg transition-colors"
									>
										<Clock className="h-5 w-5 mr-2" />
										{updatingId === order.id ? 'Označuji…' : 'Připraveno'}
									</button>
								)}
								
								{isPrepared && (
									<button
										onClick={() => markServed(order.id)}
										disabled={updatingId === order.id}
										className="w-full inline-flex items-center justify-center bg-green-600 hover:bg-green-700 text-white font-medium py-2.5 rounded-lg transition-colors"
									>
										<CheckCircle2 className="h-5 w-5 mr-2" />
										{updatingId === order.id ? 'Označuji…' : 'Vydáno'}
									</button>
								)}
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
};
