import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Role } from '../../types';
import { ROUTES, isActivePath } from '../../routes/paths';
import { useT } from '../../i18n/useT';
import { Icon } from '../ui/Icon';
import { SidebarToggle } from './SidebarToggle';
import { getTokenDisplayName } from '../../utils/userDisplayName';

type Link = { path: string; label: string; icon: 'home' | 'wrench' | 'car' | 'driver' | 'alert' | 'user' | 'calendar' | 'sparkles' | 'info' | 'history' | 'search' | 'package' | 'chart' | 'building' | 'bell' };
const readPageScrollTop = () => Math.max(
  document.querySelector<HTMLElement>('.app-workspace main[role="main"]')?.scrollTop ?? 0,
  document.scrollingElement?.scrollTop ?? 0,
  window.scrollY ?? 0,
);

export function SlidingSidebar({ role, open, onClose, showRentals = false, displayName }: { role: Role; open: boolean; onClose: () => void; showRentals?: boolean; displayName?: string }) {
  const navigate = useNavigate(); const { pathname } = useLocation(); const t = useT();
  const [scrollHomeOnly, setScrollHomeOnly] = useState(false);
  const scrollHomeOnlyRef = useRef(false);
  const [closing, setClosing] = useState(false);
  const wasOpen = useRef(open);
  const scrollTopAfterNavigation = useRef(false);
  const holdExpandedUntilNewScrollRef = useRef(false);
  const nextScrollGestureArmedRef = useRef(false);
  const touchStartYRef = useRef<number | null>(null);
  const touchStartXRef = useRef<number | null>(null);
  const touchStartedOnDockRef = useRef(false);
  const touchStartedWhileHeldRef = useRef(false);
  const touchStartedWhileScrolledRef = useRef(false);
  const userGestureMovedRef = useRef(false);
  const gestureDismissalHandledRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  // Scroll-speed tracking. Momentum only ever slows down, so a clear speed-up
  // means the finger started a NEW swipe. This works even
  // when iOS withholds touch events while the previous momentum scroll settles.
  const speedSampleTimeRef = useRef(0);
  const speedPointsRef = useRef<{ t: number; top: number }[]>([]);
  const speedHistoryRef = useRef<number[]>([]); // smoothed speeds in px per ms
  const programmaticScrollUntilRef = useRef(0);
  const holdStartedAtRef = useRef(0);
  const keepSidebarExpandedWhileReturningToTop = useRef(false);
  const previousTopScrollPosition = useRef(0);
  // The global gesture listeners are registered once, so keep their callbacks
  // pointed at the latest controlled drawer state and close handler.
  const openRef = useRef(open);
  const onCloseRef = useRef(onClose);
  openRef.current = open;
  onCloseRef.current = onClose;
  // Opt-in on-screen event log: open the app with ?sbdebug=1 to see it.
  // Remembered for the browser tab, so it survives login redirects and route changes.
  // ?sbdebug=0 turns it off again.
  const debugOn = (() => {
    if (typeof window === 'undefined') return false;
    try {
      const m = /[?&]sbdebug(?:=(\w+))?/.exec(window.location.search);
      if (m) window.sessionStorage.setItem('sbdebug', m[1] === '0' ? '0' : '1');
      return window.sessionStorage.getItem('sbdebug') === '1';
    } catch {
      return /[?&]sbdebug\b/.test(window.location.search);
    }
  })();
  const debugLinesRef = useRef<string[]>([]);
  const debugT0Ref = useRef(typeof performance !== 'undefined' ? performance.now() : 0);
  const debugLastRef = useRef<Record<string, number>>({});
  const debugTimerRef = useRef<number | null>(null);
  const [, setDebugTick] = useState(0);
  const dbgRef = useRef<(msg: string, throttleKey?: string, throttleMs?: number) => void>(() => {});
  dbgRef.current = (msg, throttleKey, throttleMs = 100) => {
    if (!debugOn) return;
    const now = performance.now();
    if (throttleKey) {
      if (now - (debugLastRef.current[throttleKey] ?? 0) < throttleMs) return;
      debugLastRef.current[throttleKey] = now;
    }
    debugLinesRef.current = [...debugLinesRef.current.slice(-27), `${Math.round(now - debugT0Ref.current)} ${msg}`];
    if (debugTimerRef.current === null) {
      debugTimerRef.current = window.setTimeout(() => { debugTimerRef.current = null; setDebugTick(n => n + 1); }, 120);
    }
  };
  const scrollMainToTop = useCallback(() => {
    programmaticScrollUntilRef.current = performance.now() + 1500;
    document.querySelector<HTMLElement>('.app-workspace main[role="main"]')?.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!scrollTopAfterNavigation.current) return;
    scrollTopAfterNavigation.current = false;
    scrollMainToTop();
  }, [pathname, scrollMainToTop]);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      setClosing(false);
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    setClosing(true);
    const timer = window.setTimeout(() => setClosing(false), 420);
    return () => window.clearTimeout(timer);
  }, [open]);
  useEffect(() => {
    const main = document.querySelector<HTMLElement>('.app-workspace main[role="main"]');
    const isMobileViewport = () => window.matchMedia('(max-width: 767px)').matches;
    lastScrollTopRef.current = readPageScrollTop();
    const collapseDockForUserScroll = (reason = 'unknown') => {
      dbgRef.current(`COLLAPSE <- ${reason}`);
      holdExpandedUntilNewScrollRef.current = false;
      nextScrollGestureArmedRef.current = false;
      scrollHomeOnlyRef.current = true;
      setScrollHomeOnly(true);
    };
    const handleUserSwipe = () => {
      // Safari can report one physical swipe through both touch and pointer
      // events. Parent layouts implement onClose as a toggle, so handle only
      // the first event or the drawer can immediately open again.
      if (gestureDismissalHandledRef.current) return;
      gestureDismissalHandledRef.current = true;
      holdExpandedUntilNewScrollRef.current = false;
      nextScrollGestureArmedRef.current = false;
      if (openRef.current) {
        onCloseRef.current();
        if (readPageScrollTop() > 48) collapseDockForUserScroll('swipe from expanded dock');
        return;
      }
      collapseDockForUserScroll('downward page swipe');
    };
    const onTouchStart = (event: TouchEvent) => {
      // Record every finger start. The tap that expands the collapsed dock ends
      // before its click handler sets the hold flag, so it cannot collapse it.
      // This also avoids losing the next swipe if the browser is still applying
      // momentum from the previous scroll.
      touchStartYRef.current = event.touches[0]?.clientY ?? null;
      touchStartXRef.current = event.touches[0]?.clientX ?? null;
      gestureDismissalHandledRef.current = false;
      const target = event.target instanceof Element ? event.target : null;
      // Only gestures that start inside the actual drawer belong to navigation.
      // The open layer also contains the full-screen backdrop, so do not match it.
      touchStartedOnDockRef.current = Boolean(
        target?.closest('.sliding-sidebar')
      );
      dbgRef.current(`touchstart onDock=${touchStartedOnDockRef.current} hold=${holdExpandedUntilNewScrollRef.current} armed=${nextScrollGestureArmedRef.current}`);

      touchStartedWhileHeldRef.current = holdExpandedUntilNewScrollRef.current;
      touchStartedWhileScrolledRef.current = readPageScrollTop() > 48;
      if (touchStartedWhileHeldRef.current) {
        // A touch beginning during existing momentum is only armed after the
        // finger actually moves; touchstart alone must not dismiss the drawer.
        nextScrollGestureArmedRef.current = false;
        userGestureMovedRef.current = false;
      }
    };
    const onTouchMove = (event: TouchEvent) => {
      dbgRef.current(`touchmove onDock=${touchStartedOnDockRef.current} hold=${holdExpandedUntilNewScrollRef.current}`, 'touchmove', 150);
      // Do not wait for the browser's scroll event: iOS may postpone that event
      // while the previous momentum scroll is settling. Detect the new finger
      // movement itself so the dock reacts during that interval.
      // A page that is already scrolled has scrollHomeOnly=true. That must not
      // suppress a fresh swipe on the backdrop while the drawer is open.
      if (!isMobileViewport()) return;
      const currentY = event.touches[0]?.clientY ?? event.changedTouches[0]?.clientY;
      const currentX = event.touches[0]?.clientX ?? event.changedTouches[0]?.clientX;
      if (currentY === undefined || currentX === undefined || touchStartYRef.current === null || touchStartXRef.current === null) return;

      const fingerDelta = touchStartYRef.current - currentY;
      const horizontalDelta = touchStartXRef.current - currentX;
      // Collapse only on a downward page scroll (finger travels upward). A
      // reverse swipe is the user's return toward the top and should leave the
      // dock expanded until the page reaches its top naturally.
      const isDownwardPageSwipe = fingerDelta > 8 && fingerDelta > Math.abs(horizontalDelta) * 1.05;
      // Snapshot these at touchstart. Scroll momentum can change the live
      // scroll position and the dock's hold state before touchmove is handled.
      if (isDownwardPageSwipe && (touchStartedWhileHeldRef.current || touchStartedWhileScrolledRef.current || openRef.current)) {
        userGestureMovedRef.current = true;
        nextScrollGestureArmedRef.current = true;
        handleUserSwipe();
      }
    };
    const onTouchEnd = () => {
      dbgRef.current('touchend/cancel');
      touchStartYRef.current = null;
      touchStartXRef.current = null;
      touchStartedOnDockRef.current = false;
      touchStartedWhileHeldRef.current = false;
      touchStartedWhileScrolledRef.current = false;
      gestureDismissalHandledRef.current = false;
      if (holdExpandedUntilNewScrollRef.current && !userGestureMovedRef.current) {
        nextScrollGestureArmedRef.current = false;
      }
    };
    const onWheel = (event: WheelEvent) => {
      dbgRef.current(`wheel dy=${Math.round(event.deltaY)}`, 'wheel', 150);
      if (!isMobileViewport() || !holdExpandedUntilNewScrollRef.current) return;
      nextScrollGestureArmedRef.current = event.deltaY > 0;
      if (nextScrollGestureArmedRef.current) collapseDockForUserScroll('wheel');
    };
    const update = () => {
      if (!isMobileViewport()) return;
      const currentTop = readPageScrollTop();
      const scrollDelta = currentTop - lastScrollTopRef.current;
      lastScrollTopRef.current = currentTop;

      // Detect a brand-new swipe from the scroll speed itself.
      // Speed is averaged over the last few samples and compared with the highest
      // speed seen in the last few samples, so timing jitter between scroll events
      // during a fast coast is never mistaken for a new swipe.
      const now = performance.now();
      let newSwipeDetected = false;
      if (now < programmaticScrollUntilRef.current) {
        // Our own smooth scroll-to-top: never a swipe. Keep the window open while it moves.
        if (scrollDelta !== 0) {
          programmaticScrollUntilRef.current = Math.max(programmaticScrollUntilRef.current, now + 150);
        }
        speedSampleTimeRef.current = now;
        speedPointsRef.current = [{ t: now, top: currentTop }];
        speedHistoryRef.current = [];
      } else {
        const dt = now - speedSampleTimeRef.current;
        if (dt >= 12) {
          speedSampleTimeRef.current = now;
          // Not while the page bounces at its very end.
          const scroller = main && main.scrollHeight > main.clientHeight ? main : document.scrollingElement;
          const atBottomEdge = scroller ? currentTop >= scroller.scrollHeight - scroller.clientHeight - 2 : false;
          if (dt > 120) {
            // The page was still, so this is the first scroll event of a new movement.
            // A real swipe already moves several pixels in its first frame; this reacts
            // at once instead of waiting for more samples.
            newSwipeDetected = !atBottomEdge && Math.abs(scrollDelta) / 16.7 >= 0.25;
            speedPointsRef.current = [{ t: now, top: currentTop }];
            speedHistoryRef.current = [];
          } else {
            const points = speedPointsRef.current;
            points.push({ t: now, top: currentTop });
            if (points.length > 3) points.shift();
            if (points.length === 3) {
              const first = points[0];
              const last = points[2];
              const speed = Math.abs(last.top - first.top) / (last.t - first.t);
              const history = speedHistoryRef.current;
              const recentMax = history.length ? Math.max(...history.slice(-5)) : 0;
              // From rest or a slow tail a smaller step is enough; during a fast coast
              // keep the larger margin so timing jitter is not taken for a swipe.
              const floor = recentMax < 0.2 ? 0.12 : 0.3;
              newSwipeDetected = !atBottomEdge && speed > recentMax * 1.5 + floor;
              history.push(speed);
              if (history.length > 8) history.shift();
            }
          }
        }
      }

      dbgRef.current(`scroll top=${Math.round(currentTop)} v=${(speedHistoryRef.current[speedHistoryRef.current.length - 1] ?? 0).toFixed(2)} hold=${holdExpandedUntilNewScrollRef.current} armed=${nextScrollGestureArmedRef.current}`, 'scroll', 100);
      if (holdExpandedUntilNewScrollRef.current) {
        // Stay expanded while the page only coasts. Collapse on the next swipe,
        // even if the previous scroll has not finished yet.
        if (scrollDelta > 0 && currentTop > 48 &&
            (nextScrollGestureArmedRef.current ||
              (newSwipeDetected && now - holdStartedAtRef.current > 250))) {
          collapseDockForUserScroll(newSwipeDetected ? 'scroll speed-up' : 'scroll while armed');
        }
        return;
      }

      if (keepSidebarExpandedWhileReturningToTop.current) {
        if (currentTop <= 2) {
          keepSidebarExpandedWhileReturningToTop.current = false;
          // Keep the expanded rail at the top too; don't let this same scroll
          // event immediately re-apply the normal collapse-at-top rule.
          return;
        } else if (currentTop <= previousTopScrollPosition.current) {
          previousTopScrollPosition.current = currentTop;
          return;
        } else {
          keepSidebarExpandedWhileReturningToTop.current = false;
        }
      }
      const next = currentTop > 48 ? true : currentTop <= 2 ? false : scrollHomeOnlyRef.current;
      if (next === scrollHomeOnlyRef.current) return;
      scrollHomeOnlyRef.current = next;
      setScrollHomeOnly(next);
    };
    update();
    document.addEventListener('scroll', update, { passive: true, capture: true });
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true, capture: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true, capture: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true });
    document.addEventListener('wheel', onWheel, { passive: true, capture: true });
    main?.addEventListener('scroll', update, { passive: true });
    return () => {
      document.removeEventListener('scroll', update, true);
      window.removeEventListener('scroll', update);
      window.removeEventListener('touchstart', onTouchStart, true);
      window.removeEventListener('touchmove', onTouchMove, true);
      window.removeEventListener('touchend', onTouchEnd, true);
      window.removeEventListener('touchcancel', onTouchEnd, true);
      document.removeEventListener('wheel', onWheel, true);
      main?.removeEventListener('scroll', update);
    };
  }, []);
  useEffect(() => {
    if (!open || window.matchMedia('(min-width: 768px)').matches) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);
  const links: Link[] = role === 'customer' ? [
    { path: ROUTES.customer.dashboard, label: t.dashboard, icon: 'home' },
    { path: ROUTES.customer.bookService, label: t.bookService, icon: 'wrench' },
    { path: ROUTES.customer.visits, label: t.visits, icon: 'info' },
    { path: ROUTES.customer.notifications, label: t.notifications, icon: 'bell' },
    ...(showRentals ? [{ path: ROUTES.customer.rentals, label: t.rentACar, icon: 'car' as const }] : []),
    { path: ROUTES.customer.sos, label: t.sos, icon: 'alert' },
    { path: ROUTES.customer.profile, label: t.profile, icon: 'user' },
  ] : role === 'employee' ? [
    { path: ROUTES.employee.dashboard, label: t.myDashboard, icon: 'home' },
    { path: ROUTES.employee.visits, label: t.openVisits, icon: 'wrench' },
    { path: ROUTES.employee.history, label: t.visitHistory, icon: 'history' },
  ] : role === 'driver' ? [
    { path: ROUTES.driver.dashboard, label: t.driverDispatch, icon: 'driver' },
  ] : [
    { path: ROUTES.admin.dashboard, label: 'Dashboard', icon: 'home' },
    { path: ROUTES.admin.branches, label: 'Branches', icon: 'building' },
    { path: ROUTES.admin.fleet, label: 'Fleet', icon: 'car' },
    { path: ROUTES.admin.staff, label: 'Employees', icon: 'user' },
    { path: ROUTES.admin.drivers, label: 'Drivers', icon: 'driver' },
    { path: ROUTES.admin.products, label: 'Products', icon: 'sparkles' },
    { path: ROUTES.admin.inventory, label: 'Inventory', icon: 'package' },
    { path: ROUTES.admin.rentals, label: 'Rentals', icon: 'car' },
    { path: ROUTES.admin.schedules, label: 'Service Schedules', icon: 'calendar' },
    { path: ROUTES.admin.emergencies, label: 'Emergencies', icon: 'alert' },
    { path: ROUTES.admin.records, label: 'Record Lookup', icon: 'search' },
    { path: ROUTES.admin.reports, label: 'Reports', icon: 'chart' },
  ];
  const title = displayName?.trim() || getTokenDisplayName() || t.appName;
  return <>
  <div className={'sliding-sidebar-layer' + (open ? ' open' : '') + (closing ? ' closing' : '') + (scrollHomeOnly && !open ? ' scroll-home-only' : '')} data-role={role} role="presentation">
    {open && <button type="button" className="sliding-sidebar-backdrop" aria-label={t.closeNavigation} onClick={onClose} />}
    <aside className="sliding-sidebar" aria-label={t.mainNavigation} data-open={open}>
      <div className="sliding-sidebar-header">
        <SidebarToggle open={open} onToggle={onClose} className="sidebar-rail-toggle" />
        <span className="font-bold sliding-sidebar-title" aria-hidden={!open}>{title}</span>
      </div>
      <nav className="sliding-sidebar-links">{links.map(link => {
        const active = isActivePath(pathname, link.path);
        return <button key={link.path} onClick={() => {
          if (scrollHomeOnly && !open && active) {
            if (window.matchMedia('(max-width: 767px)').matches) {
              holdExpandedUntilNewScrollRef.current = true;
              nextScrollGestureArmedRef.current = false;
              userGestureMovedRef.current = false;
              lastScrollTopRef.current = readPageScrollTop();
            }
            scrollHomeOnlyRef.current = false;
            setScrollHomeOnly(false);
            holdStartedAtRef.current = performance.now();
            dbgRef.current(`TAP bubble -> hold ON (top=${Math.round(readPageScrollTop())})`);
            return;
          }
          if (active) {
            if (readPageScrollTop() > 2 && window.matchMedia('(max-width: 767px)').matches) {
              keepSidebarExpandedWhileReturningToTop.current = true;
              previousTopScrollPosition.current = readPageScrollTop();
            }
            scrollMainToTop();
            return;
          }
          window.dispatchEvent(new CustomEvent('csms:exclusive-overlay-open', { detail: { source: 'navigation' } }));
          scrollTopAfterNavigation.current = true;
          navigate(link.path);
          if (open && window.matchMedia('(max-width: 767px)').matches) onClose();
        }} className={'sliding-sidebar-link' + (active ? ' active current-page' : '')} aria-label={scrollHomeOnly && !open && active ? `Open navigation, current page: ${link.label}` : link.label} title={!open ? link.label : undefined} aria-current={active ? 'page' : undefined}><Icon name={link.icon} size={19} /><span aria-hidden={!open}>{link.label}</span></button>;
      })}</nav>
    </aside>
  </div>
  {debugOn && <pre aria-hidden="true" style={{ position: 'fixed', top: 'calc(env(safe-area-inset-top, 0px) + 4px)', left: 4, right: 4, zIndex: 99999, margin: 0, padding: '4px 6px', font: '10px/1.25 ui-monospace, Menlo, monospace', color: '#7CFC00', background: 'rgba(0,0,0,.78)', borderRadius: 6, pointerEvents: 'none', whiteSpace: 'pre', overflow: 'hidden', maxHeight: '48vh' }}>{'sbdebug v6 (faster-collapse build) - ?sbdebug=0 hides\n' + debugLinesRef.current.join('\n')}</pre>}
  </>;
}
