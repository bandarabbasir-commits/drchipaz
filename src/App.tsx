import { Calendar, Home, Menu, MessageCircle, Search, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { StatusView, type StatusScreenVariant } from './components/StatusView';
import { api } from './lib/api';
import { AdminPanelPage } from './pages/AdminPanelPage';
import { BookingFlowPage } from './pages/BookingFlowPage';
import { HomePage } from './pages/HomePage';
import { MiniAppPage } from './pages/MiniAppPage';
import { MyAppointmentsPage } from './pages/MyAppointmentsPage';
import { OnlineConsultationPage } from './pages/OnlineConsultationPage';
import type { AvailabilityDay, DoctorProfile } from './shared/types';

type AppRoute =
  | { page: 'home'; section?: string }
  | { page: 'book'; serviceId?: number }
  | { page: 'consultation'; trackingCode?: string }
  | { page: 'tracking'; query?: string }
  | { page: 'miniapp' }
  | { page: 'admin' }
  | { page: 'status'; variant: StatusScreenVariant }
  | { page: 'not_found' };

const VALID_STATUS_VARIANTS: StatusScreenVariant[] = [
  'not_found',
  'network_error',
  'slot_full',
  'booking_success',
  'payment_failed',
  'session_expired',
  'bale_error',
];

function parsePath(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/index.html') return { page: 'home' };
  if (clean === '/book' || clean === '/booking.html') return { page: 'book' };
  if (clean === '/consultation' || clean === '/consultation.html') return { page: 'consultation' };
  if (clean === '/tracking' || clean === '/track.html' || clean === '/appointments') {
    return { page: 'tracking' };
  }
  if (clean === '/miniapp') return { page: 'miniapp' };
  if (clean === '/admin') return { page: 'admin' };
  if (clean.startsWith('/status/')) {
    const v = clean.slice('/status/'.length) as StatusScreenVariant;
    if (VALID_STATUS_VARIANTS.includes(v)) {
      return { page: 'status', variant: v };
    }
  }
  return { page: 'not_found' };
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => parsePath(window.location.pathname));
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [doctor, setDoctor] = useState<DoctorProfile | null>(null);
  const [availability, setAvailability] = useState<AvailabilityDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const navigate = useCallback((nextPath: string, nextRoute?: AppRoute) => {
    window.history.pushState({}, '', nextPath);
    const resolved = nextRoute || parsePath(nextPath);
    setRoute(resolved);
    setMobileMenuOpen(false);
    if (resolved.page === 'home' && resolved.section) {
      window.setTimeout(() => {
        document.getElementById(resolved.section!)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(parsePath(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const loadClinicData = useCallback(async () => {
    setLoadError(false);
    try {
      const [doc, avail] = await Promise.all([api.getDoctor(), api.getAvailability()]);
      setDoctor(doc);
      setAvailability(avail.days);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadClinicData();
  }, [loadClinicData]);

  const refreshAvailability = useCallback(async () => {
    try {
      const avail = await api.getAvailability();
      setAvailability(avail.days);
    } catch {
      // ignore transient refresh errors
    }
  }, []);

  const desktopNavLinks: Array<{
    label: string;
    path: string;
    isActive: boolean;
    onClick: () => void;
  }> = [
    {
      label: 'خانه',
      path: '/',
      isActive: route.page === 'home' && !route.section,
      onClick: () => navigate('/', { page: 'home' }),
    },
    {
      label: 'معرفی پزشک',
      path: '/#doctor',
      isActive: route.page === 'home' && route.section === 'doctor',
      onClick: () => navigate('/', { page: 'home', section: 'doctor' }),
    },
    {
      label: 'خدمات پزشکی',
      path: '/#services',
      isActive: route.page === 'home' && route.section === 'services',
      onClick: () => navigate('/', { page: 'home', section: 'services' }),
    },
    {
      label: 'نوبت‌دهی',
      path: '/booking.html',
      isActive: route.page === 'book',
      onClick: () => navigate('/booking.html', { page: 'book' }),
    },
    {
      label: 'مشاوره آنلاین',
      path: '/consultation',
      isActive: route.page === 'consultation',
      onClick: () => navigate('/consultation', { page: 'consultation' }),
    },
    {
      label: 'پیگیری درخواست',
      path: '/tracking',
      isActive: route.page === 'tracking',
      onClick: () => navigate('/tracking', { page: 'tracking' }),
    },
    {
      label: 'تماس با مطب',
      path: '/#contact',
      isActive: route.page === 'home' && route.section === 'contact',
      onClick: () => navigate('/', { page: 'home', section: 'contact' }),
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF7F2] text-[#292D2B]">
      {/* Clean Single-Row 3-Zone Top Header (56px mobile height to preserve <=15% sticky budget with bottom bar) */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-[#E8E4DE] no-print">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-4 lg:gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/', { page: 'home' });
            }}
            className="text-base sm:text-lg font-extrabold tracking-tight text-[#292D2B] whitespace-nowrap shrink-0"
          >
            دکتر زینب چائی‌پز
          </a>

          {/* Zone 2: Clean single-line text nav links */}
          <nav
            aria-label="منوی اصلی"
            className="hidden lg:flex items-center gap-5 text-[13px] font-medium text-[#535955]"
          >
            {desktopNavLinks.map((item) => (
              <a
                key={item.label}
                href={item.path}
                onClick={(e) => {
                  e.preventDefault();
                  item.onClick();
                }}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  item.isActive
                    ? 'text-[#557568] border-[#557568] font-bold'
                    : 'border-transparent hover:text-[#292D2B]'
                }`}
              >
                {item.label}
              </a>
            ))}
          </nav>

          {/* Zone 3: Primary CTA + compact mobile drawer toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/booking.html', { page: 'book' })}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#557568] hover:bg-[#456256] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              دریافت نوبت
            </button>
            <button
              type="button"
              aria-label={mobileMenuOpen ? 'بستن منو' : 'باز کردن منو'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#292D2B] hover:bg-[#F4EFE7] cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Slide Drawer */}
        {mobileMenuOpen && (
          <nav
            aria-label="منوی کامل"
            className="lg:hidden border-t border-[#E8E4DE] bg-white px-4 py-3 space-y-1 shadow-sm"
          >
            {desktopNavLinks.map((item) => (
              <a
                key={item.label}
                href={item.path}
                onClick={(e) => {
                  e.preventDefault();
                  item.onClick();
                }}
                className={`block min-h-[44px] px-3 py-2.5 rounded-xl text-sm font-medium ${
                  item.isActive ? 'bg-[#F1F5F3] text-[#456256] font-bold' : 'text-[#292D2B]'
                }`}
              >
                {item.label}
              </a>
            ))}
            <div className="pt-2 mt-2 border-t border-[#E8E4DE] grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => navigate('/miniapp', { page: 'miniapp' })}
                className="min-h-[44px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E8E4DE] text-xs font-semibold text-[#292D2B] cursor-pointer"
              >
                مینی‌اپ بله
              </button>
              <button
                type="button"
                onClick={() => navigate('/admin', { page: 'admin' })}
                className="min-h-[44px] px-3 rounded-xl bg-[#FAF7F2] border border-[#E8E4DE] text-xs font-semibold text-[#292D2B] cursor-pointer"
              >
                پنل پزشک و منشی
              </button>
            </div>
          </nav>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {loading ? (
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12 space-y-6">
            <div className="h-64 rounded-2xl bg-[#EFEAE2] animate-pulse" />
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="h-28 rounded-2xl bg-[#EFEAE2] animate-pulse" />
              <div className="h-28 rounded-2xl bg-[#EFEAE2] animate-pulse" />
              <div className="h-28 rounded-2xl bg-[#EFEAE2] animate-pulse" />
            </div>
          </div>
        ) : loadError || !doctor ? (
          <StatusView
            variant="network_error"
            primaryLabel="تلاش مجدد"
            onPrimaryAction={() => {
              setLoading(true);
              loadClinicData();
            }}
          />
        ) : route.page === 'home' ? (
          <HomePage
            doctor={doctor}
            availability={availability}
            onStartBooking={(serviceId) => navigate('/booking.html', { page: 'book', serviceId })}
            onOpenConsultation={() => navigate('/consultation', { page: 'consultation' })}
            onOpenTracking={() => navigate('/tracking', { page: 'tracking' })}
            onOpenMiniApp={() => navigate('/miniapp', { page: 'miniapp' })}
          />
        ) : route.page === 'book' ? (
          <BookingFlowPage
            doctor={doctor}
            availability={availability}
            initialServiceId={route.serviceId}
            onRefreshAvailability={refreshAvailability}
            onGoToMyAppointments={(trackingCode) =>
              navigate('/tracking', { page: 'tracking', query: trackingCode })
            }
            onGoHome={() => navigate('/', { page: 'home' })}
          />
        ) : route.page === 'consultation' ? (
          <OnlineConsultationPage
            doctor={doctor}
            initialTrackingCode={route.trackingCode}
            onGoToBooking={() => navigate('/booking.html', { page: 'book' })}
          />
        ) : route.page === 'tracking' ? (
          <MyAppointmentsPage
            initialQuery={route.query}
            availability={availability}
            onRefreshAvailability={refreshAvailability}
            onStartBooking={() => navigate('/booking.html', { page: 'book' })}
            onOpenConsultation={(code) =>
              navigate('/consultation', { page: 'consultation', trackingCode: code })
            }
          />
        ) : route.page === 'miniapp' ? (
          <MiniAppPage
            doctor={doctor}
            availability={availability}
            onRefreshAvailability={refreshAvailability}
          />
        ) : route.page === 'admin' ? (
          <AdminPanelPage doctor={doctor} onClinicUpdated={loadClinicData} />
        ) : route.page === 'status' ? (
          <StatusView
            variant={route.variant}
            primaryLabel="رفتن به صفحه دریافت نوبت"
            onPrimaryAction={() => navigate('/booking.html', { page: 'book' })}
            secondaryLabel="بازگشت به صفحه اصلی"
            onSecondaryAction={() => navigate('/', { page: 'home' })}
          />
        ) : (
          <StatusView
            variant="not_found"
            primaryLabel="بازگشت به صفحه اصلی"
            onPrimaryAction={() => navigate('/', { page: 'home' })}
            secondaryLabel="دریافت نوبت"
            onSecondaryAction={() => navigate('/booking.html', { page: 'book' })}
          />
        )}
      </main>

      {/* Quiet, Structured Footer */}
      <footer className="bg-white border-t border-[#E8E4DE] py-10 pb-24 md:pb-10 mt-auto no-print">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 space-y-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-1.5">
              <p className="text-base font-extrabold text-[#292D2B]">
                {doctor?.fullName || 'دکتر زینب چائی‌پز'}
              </p>
              <p className="text-xs text-[#535955]">
                {doctor?.specialty || 'متخصص و جراح زنان، زایمان و نازایی'} — بندرعباس
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-[#535955]">
              <a
                href="/booking.html"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/booking.html', { page: 'book' });
                }}
                className="hover:text-[#557568]"
              >
                دریافت نوبت
              </a>
              <a
                href="/consultation"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/consultation', { page: 'consultation' });
                }}
                className="hover:text-[#557568]"
              >
                مشاوره آنلاین
              </a>
              <a
                href="/tracking"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/tracking', { page: 'tracking' });
                }}
                className="hover:text-[#557568]"
              >
                پیگیری درخواست
              </a>
              <a
                href="/miniapp"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/miniapp', { page: 'miniapp' });
                }}
                className="hover:text-[#557568]"
              >
                مینی‌اپ بله
              </a>
              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/admin', { page: 'admin' });
                }}
                className="hover:text-[#557568]"
              >
                پنل پزشک و منشی
              </a>
              <a
                href="/api/v1/openapi"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#557568]"
              >
                مستندات API
              </a>
            </div>
          </div>

          <div className="pt-5 border-t border-[#E8E4DE] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-[#737873]">
            <span>© ۱۴۰۵ دکتر زینب چائی‌پز — تمامی حقوق محفوظ است.</span>
            <span>این وب‌سایت جایگزین معاینه حضوری و خدمات اورژانس پزشکی نیست.</span>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Navigation Bar (56px height -> total mobile sticky = 112px / 844px = 13.3% <= 15%) */}
      <nav
        aria-label="ناوبری پایین موبایل"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-[#E8E4DE] grid grid-cols-4 items-center no-print"
      >
        {[
          {
            id: 'home',
            label: 'خانه',
            icon: Home,
            active: route.page === 'home',
            onClick: () => navigate('/', { page: 'home' }),
          },
          {
            id: 'book',
            label: 'نوبت‌دهی',
            icon: Calendar,
            active: route.page === 'book',
            onClick: () => navigate('/booking.html', { page: 'book' }),
          },
          {
            id: 'consultation',
            label: 'مشاوره',
            icon: MessageCircle,
            active: route.page === 'consultation',
            onClick: () => navigate('/consultation', { page: 'consultation' }),
          },
          {
            id: 'tracking',
            label: 'پیگیری',
            icon: Search,
            active: route.page === 'tracking',
            onClick: () => navigate('/tracking', { page: 'tracking' }),
          },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={tab.onClick}
              className={`h-full flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                tab.active ? 'text-[#557568] font-bold' : 'text-[#737873]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="text-[11px] leading-none">{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
