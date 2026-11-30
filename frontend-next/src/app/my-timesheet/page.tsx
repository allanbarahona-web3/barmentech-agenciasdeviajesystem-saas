"use client";

export const dynamic = 'force-dynamic';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { getStoredSession } from '@/lib/auth-api';
import { canViewTimesheet } from '@/lib/attendance-permissions';
import { getAttendanceMySummary, getAttendanceMyEntries } from '@/lib/attendance-api';
import { formatAttendanceState } from '@/lib/attendance-labels';
import { LoadingModal } from '@/components/loading-modal';
import { CorrectionsModal } from '@/components/corrections-modal';
import { addCalendarDays, formatBusinessDate, tenantCalendarToday } from '@/shared/regional';
import { useTenantDateTimeFormatter, useTenantRegional } from '@/shared/regional/tenant-regional-provider';

const getDefaultDateRange = (timeZone: string) => {
  const end = tenantCalendarToday(timeZone);
  return {
    startDate: addCalendarDays(end, -7),
    endDate: end,
  };
};

const formatDuration = (seconds: number | null): string => {
  if (seconds === null || seconds === undefined) return '-';
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  
  if (hours > 0) {
    return `${hours}h ${minutes}m ${secs}s`;
  }
  return `${minutes}m ${secs}s`;
};

export default function MyTimesheetPage() {
  const router = useRouter();
  const { timeZone, isConfigured } = useTenantRegional();
  const formatTenantDateTime = useTenantDateTimeFormatter();
  const [loading, setLoading] = useState(true);
  const [loadingModalOpen, setLoadingModalOpen] = useState(false);
  const [loadingModalState, setLoadingModalState] = useState<"loading" | "success" | "error">("loading");
  const [loadingModalMessage, setLoadingModalMessage] = useState('');
  const [dateRange, setDateRange] = useState({ startDate: '', endDate: '' });
  const [appliedDateRange, setAppliedDateRange] = useState({ startDate: '', endDate: '' });
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof getAttendanceMySummary>> | null>(null);
  const [entries, setEntries] = useState<Awaited<ReturnType<typeof getAttendanceMyEntries>>>([]);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [isCorrectionsModalOpen, setIsCorrectionsModalOpen] = useState(false);
  const initializedTenantDefaults = useRef(false);

  useEffect(() => {
    if (!isConfigured || initializedTenantDefaults.current) return;

    const defaults = getDefaultDateRange(timeZone);
    initializedTenantDefaults.current = true;
    setDateRange(defaults);
    setAppliedDateRange(defaults);
  }, [isConfigured, timeZone]);

  const load = useCallback(async () => {
  if (!appliedDateRange.startDate || !appliedDateRange.endDate) return;
  setLoading(true);

  try {
    const [summaryData, entriesData] = await Promise.all([
      getAttendanceMySummary(
        appliedDateRange.startDate,
        appliedDateRange.endDate,
      ),
      getAttendanceMyEntries(
        appliedDateRange.startDate,
        appliedDateRange.endDate,
      ),
    ]);

    setSummary(summaryData);
    setEntries(entriesData);
  } catch (err) {
    setLoadingModalOpen(true);
    setLoadingModalState("error");
    setLoadingModalMessage(
      err instanceof Error
        ? err.message
        : "No se pudo cargar el timesheet.",
    );
  } finally {
    setLoading(false);
  }
}, [appliedDateRange]);

  useEffect(() => {
    const session = getStoredSession();
    if (!session?.user?.id) {
      router.replace('/');
      return;
    }

    const role = String(session.user.role || '').toUpperCase();
    if (!canViewTimesheet(role)) {
      router.replace('/contracts');
      return;
    }

    if (isConfigured) {
      void load();
    }
  }, [router, load, isConfigured]);

  const efficiency = useMemo(() => summary?.avgEfficiency ?? 0, [summary]);

  return (
    <main className="app-shell space-y-6">
      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <h1 className="text-2xl font-bold text-gray-900">Mi Timesheet</h1>
        <p className="text-sm text-gray-600 mt-1">Consulta tus acumulados y marcajes por período.</p>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-sm text-gray-600 mb-1">Inicio</label>
            <input type="date" className="border rounded-md px-3 py-2" value={dateRange.startDate} disabled={!isConfigured} onChange={(e) => setDateRange({ ...dateRange, startDate: e.target.value })} />
          </div>
          <div>
            <label className="block text-sm text-gray-600 mb-1">Fin</label>
            <input type="date" className="border rounded-md px-3 py-2" value={dateRange.endDate} disabled={!isConfigured} onChange={(e) => setDateRange({ ...dateRange, endDate: e.target.value })} />
          </div>
          <button
  type="button"
  onClick={() => {
    setAppliedDateRange(dateRange);
  }}
  disabled={!isConfigured || !dateRange.startDate || !dateRange.endDate}
  className="rounded-md bg-gray-900 text-white px-4 py-2 text-sm font-medium"
>
  🔍 Buscar
</button>

<button
  type="button"
  onClick={() => {
    const defaults = getDefaultDateRange(timeZone);

    setDateRange(defaults);
    setAppliedDateRange(defaults);
  }}
  disabled={!isConfigured}
  className="rounded-md bg-gray-200 text-gray-700 px-4 py-2 text-sm font-medium"
>
  🧹 Limpiar
</button>

</div>

</section>
      

      <section className="rounded-xl border border-gray-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 text-sm">
        <div className="rounded-lg bg-gray-50 p-3"><div className="text-gray-500">Horas pagadas</div><div className="font-semibold text-gray-900">{summary?.totalPaidHours ?? 0}</div></div>
        <div className="rounded-lg bg-gray-50 p-3"><div className="text-gray-500">Horas efectivas</div><div className="font-semibold text-gray-900">{summary?.totalEffectiveHours ?? 0}</div></div>
        <div className="rounded-lg bg-gray-50 p-3"><div className="text-gray-500">Horas OT</div><div className="font-semibold text-gray-900">{summary?.totalOtHours ?? 0}</div></div>
        <div className="rounded-lg bg-gray-50 p-3"><div className="text-gray-500">Eficiencia</div><div className="font-semibold text-gray-900">{efficiency}%</div></div>
        <div className="rounded-lg bg-gray-50 p-3"><div className="text-gray-500">Dias trabajados</div><div className="font-semibold text-gray-900">{summary?.workingDays ?? 0}</div></div>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-5 overflow-x-auto">
        <h2 className="text-lg font-semibold text-gray-900 mb-3">Marcajes del periodo</h2>
        <p className="text-sm text-gray-500 mb-3">
          {formatBusinessDate(appliedDateRange.startDate)} → {formatBusinessDate(appliedDateRange.endDate)}
        </p>
        {loading ? <p className="text-sm text-gray-600">Cargando...</p> : null}
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-gray-600">
              <th className="py-2 pr-3">Fecha</th>
              <th className="py-2 pr-3">Estado</th>
              <th className="py-2 pr-3">Inicio</th>
              <th className="py-2 pr-3">Fin</th>
              <th className="py-2 pr-3">Duración</th>
              <th className="py-2 pr-3">Correcciones</th>
            </tr>
          </thead>
          <tbody>
            {(entries || []).map((entry) => (
              <tr key={entry.id} className="border-b border-gray-100 text-gray-800">
                <td className="py-2 pr-3">
                  {formatBusinessDate(entry.date)}
                </td>
                <td className="py-2 pr-3 font-medium">{formatAttendanceState(entry.type)}</td>
                <td className="py-2 pr-3">{formatTenantDateTime(entry.clockIn)}</td>
                <td className="py-2 pr-3">{entry.clockOut ? formatTenantDateTime(entry.clockOut) : '-'}</td>
                <td className="py-2 pr-3">{entry.type === 'OFF' ? '-' : formatDuration(entry.duration)}</td>
                <td className="py-2 pr-3">
                  {(entry.correctionCount || 0) > 0 ? (
                    <button
                      onClick={() => {
                        setSelectedEntryId(entry.id);
                        setIsCorrectionsModalOpen(true);
                      }}
                      className="text-blue-600 hover:text-blue-800 text-xs font-medium"
                    >
                      📝 Corregido ({entry.correctionCount})
                    </button>
                  ) : (
                    <span className="text-gray-400 text-xs">-</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <LoadingModal
        isOpen={loadingModalOpen}
        state={loadingModalState}
        loadingMessage={loadingModalMessage}
        successMessage={loadingModalMessage}
        errorMessage={loadingModalMessage}
        onClose={() => setLoadingModalOpen(false)}
        autoCloseDelay={2000}
      />

      <CorrectionsModal
        entryId={selectedEntryId}
        isOpen={isCorrectionsModalOpen}
        onClose={() => {
          setIsCorrectionsModalOpen(false);
          setSelectedEntryId(null);
        }}
      />
    </main>
  );
}
