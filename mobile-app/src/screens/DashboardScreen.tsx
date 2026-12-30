import React, { useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ICE_THEME } from '../theme/iceTheme';
import type { DashboardPayload, RecentActivityItem } from '../services/apiClient';

interface DashboardScreenProps {
  dashboard: DashboardPayload;
  isRefreshing: boolean;
  onRefresh: () => void;
  onLogout: () => void;
}

const PROMO_SLIDES = [
  {
    id: 'promo-1',
    title: 'Shop More, Save More',
    subtitle: 'Up to 70% OFF',
    cta: 'Shop Now',
    colors: ['#1D4ED8', '#2563EB', '#38BDF8'] as const,
  },
  {
    id: 'promo-2',
    title: 'Superfast B2B Recharge',
    subtitle: 'High Margin Slabs',
    cta: 'Explore Plans',
    colors: ['#0F766E', '#0D9488', '#38BDF8'] as const,
  },
  {
    id: 'promo-3',
    title: 'Instant Wallet Credit',
    subtitle: '24x7 Auto UPI & IMPS',
    cta: 'Add Balance',
    colors: ['#4338CA', '#6366F1', '#38BDF8'] as const,
  },
  {
    id: 'promo-4',
    title: 'Bill Pay Cashback',
    subtitle: 'Zero Convenience Fee',
    cta: 'Pay Now',
    colors: ['#1E3A8A', '#2563EB', '#60A5FA'] as const,
  },
];

const QUICK_SERVICES = [
  { id: 'dth', label: 'DTH', icon: 'satellite-dish', color: '#2563EB', bg: '#E0F2FE' },
  { id: 'electricity', label: 'Electricity', icon: 'flash', color: '#F59E0B', bg: '#FEF3C7' },
  { id: 'water', label: 'Water', icon: 'water', color: '#0EA5E9', bg: '#E0F2FE' },
  { id: 'gas', label: 'Gas', icon: 'flame', color: '#EA580C', bg: '#FFEDD5' },
  { id: 'fastag', label: 'FASTag', icon: 'car-sport', color: '#16A34A', bg: '#DCFCE7' },
  { id: 'more', label: 'More', icon: 'grid', color: '#2563EB', bg: '#DBEAFE' },
] as const;

const SHOP_PRODUCTS = [
  {
    id: 'prod-1',
    name: 'Studio Headphones',
    discount: '50% OFF',
    price: '₹999',
    mrp: '₹1,999',
    icon: 'headset' as const,
    tint: '#1E293B',
  },
  {
    id: 'prod-2',
    name: 'Smart Watch Pro',
    discount: '40% OFF',
    price: '₹2,499',
    mrp: '₹4,199',
    icon: 'watch' as const,
    tint: '#0F172A',
  },
  {
    id: 'prod-3',
    name: 'AirPods Buds',
    discount: '45% OFF',
    price: '₹1,499',
    mrp: '₹2,699',
    icon: 'earbuds-outline' as const,
    tint: '#334155',
  },
  {
    id: 'prod-4',
    name: 'Sprint Shoes',
    discount: '35% OFF',
    price: '₹1,999',
    mrp: '₹3,099',
    icon: 'shoe-sneaker' as const,
    tint: '#1D4ED8',
  },
];

function formatActivityTime(iso: string | null): string {
  if (!iso) return 'Today';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return 'Today';
  }
}

function getInitials(name: string): string {
  const parts = String(name || 'ERS')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ER';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function DashboardScreen({
  dashboard,
  isRefreshing,
  onRefresh,
  onLogout,
}: DashboardScreenProps) {
  const isConsumerUser = String(dashboard.user.userType || '').toUpperCase() === 'USER';
  const [activePromoIndex, setActivePromoIndex] = useState(0);
  const [activeTab, setActiveTab] = useState<'home' | 'recharge' | 'cart' | 'bills' | 'account'>(
    isConsumerUser ? 'recharge' : 'home',
  );
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});

  const promo = PROMO_SLIDES[activePromoIndex];
  const initials = useMemo(() => getInitials(dashboard.user.name), [dashboard.user.name]);
  const unreadCount = dashboard.unreadNotifications || 0;

  function showComingSoon(featureName: string) {
    Alert.alert(featureName, `${featureName} module is scheduled for the next app phase.`);
  }

  function confirmLogout() {
    Alert.alert('Sign Out', 'Do you want to sign out of Easy Recharge Solution?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign Out', style: 'destructive', onPress: onLogout },
    ]);
  }

  const recentList: RecentActivityItem[] = dashboard.recentActivity || [];

  return (
    <LinearGradient
      colors={['#DCEEFF', '#EFF7FF', '#E4EFFF']}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={styles.rootBg}
    >
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        {/* Top App Bar matching reference */}
        <View style={styles.topHeader}>
          <Pressable
            onPress={confirmLogout}
            style={styles.menuBtn}
            accessibilityLabel="Menu and Logout"
          >
            <Ionicons name="menu" size={24} color={ICE_THEME.colors.navy} />
          </Pressable>

          <View style={styles.headerBrandWrap}>
            <LinearGradient
              colors={['#38BDF8', '#2563EB', '#1D4ED8']}
              style={styles.headerErsCircle}
            >
              <Text style={styles.headerErsText}>ERS</Text>
            </LinearGradient>
            <View>
              <Text style={styles.headerBrandTitle} numberOfLines={1}>
                Easy Recharge
              </Text>
              <Text style={styles.headerBrandSub} numberOfLines={1}>
                Solution
              </Text>
            </View>
          </View>

          <View style={styles.headerRight}>
            <Pressable
              onPress={() => showComingSoon('Notifications')}
              style={styles.bellWrap}
            >
              <Ionicons name="notifications-outline" size={24} color={ICE_THEME.colors.navy} />
              {unreadCount > 0 ? (
                <View style={styles.bellBadge}>
                  <Text style={styles.bellBadgeText}>
                    {unreadCount > 99 ? '99+' : String(unreadCount)}
                  </Text>
                </View>
              ) : null}
            </Pressable>

            <Pressable onPress={confirmLogout} style={styles.avatarWrap}>
              <LinearGradient
                colors={['#3B82F6', '#1D4ED8']}
                style={styles.headerAvatar}
              >
                <Text style={styles.headerAvatarText}>{initials}</Text>
              </LinearGradient>
              <View style={styles.onlineDot} />
            </Pressable>
          </View>
        </View>

        {/* Main Scrollable Dashboard */}
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={onRefresh}
              tintColor={ICE_THEME.colors.primary}
              colors={[ICE_THEME.colors.primary]}
            />
          }
        >
          {/* Row 1: Welcome Back Card + Wallet Balance Card */}
          <View style={styles.heroSplitRow}>
            {/* Left: Welcome Back Card */}
            <LinearGradient
              colors={['rgba(255,255,255,0.92)', 'rgba(219,238,255,0.85)']}
              style={[styles.heroCard, styles.welcomeCard]}
            >
              <View style={styles.welcomeTopRow}>
                <View style={styles.profileCircleOuter}>
                  <LinearGradient
                    colors={['#60A5FA', '#2563EB']}
                    style={styles.profileCircleInner}
                  >
                    <Text style={styles.profileInitials}>{initials}</Text>
                  </LinearGradient>
                  <View style={styles.crownPin}>
                    <MaterialCommunityIcons name="crown" size={11} color="#FFFFFF" />
                  </View>
                </View>
                <View style={styles.welcomeNameCol}>
                  <Text style={styles.welcomeLabel}>Welcome Back! 👋</Text>
                  <Text style={styles.welcomeName} numberOfLines={1}>
                    {dashboard.user.name}
                  </Text>
                </View>
              </View>

              <LinearGradient
                colors={['#FDE68A', '#FBBF24']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.tierPill}
              >
                <MaterialCommunityIcons name="crown" size={12} color="#78350F" />
                <Text style={styles.tierPillText} numberOfLines={1}>
                  {dashboard.user.tierLabel || 'Premium User'}
                </Text>
              </LinearGradient>
            </LinearGradient>

            {/* Right: Wallet Balance Card */}
            <LinearGradient
              colors={['rgba(255,255,255,0.94)', 'rgba(214,235,255,0.88)']}
              style={[styles.heroCard, styles.walletCard]}
            >
              <View style={styles.walletInfoCol}>
                <Text style={styles.walletTitle}>Wallet Balance</Text>
                <Text style={styles.walletAmount} numberOfLines={1} adjustsFontSizeToFit>
                  ₹{dashboard.wallet.balanceFormatted}
                </Text>
                <Pressable
                  onPress={() => showComingSoon('Add Money')}
                  style={styles.addMoneyWrap}
                >
                  <LinearGradient
                    colors={['#3B82F6', '#1D4ED8']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 1, y: 0 }}
                    style={styles.addMoneyPill}
                  >
                    <Text style={styles.addMoneyText}>+ Add Money</Text>
                  </LinearGradient>
                </Pressable>
              </View>

              {/* 3D Wallet Emblem */}
              <View style={styles.walletVisualBox}>
                <View style={styles.goldCoinBack} />
                <View style={styles.goldCoinFront}>
                  <Text style={styles.coinRupee}>₹</Text>
                </View>
                <LinearGradient
                  colors={['#3B82F6', '#1D4ED8']}
                  style={styles.wallet3D}
                >
                  <View style={styles.walletClasp} />
                </LinearGradient>
              </View>
            </LinearGradient>
          </View>

          {/* Direct Recharge Option placeholder for consumer USER signups */}
          {isConsumerUser ? (
            <View style={styles.userRechargeBanner}>
              <Text style={styles.userRechargeTitle}>Recharge Option (USER)</Text>
              <Text style={styles.userRechargeSub}>
                Verified via WhatsApp OTP. Recharge execution screen is ready for next step configuration.
              </Text>
            </View>
          ) : null}

          {/* Row 2: Three Action Feature Cards (Mobile Recharge / Bill Payments / Shopping & Offers) */}
          <View style={styles.featureRow}>
            {/* Card 1: Mobile Recharge */}
            <View style={styles.featureCard}>
              <View style={styles.liveTag}>
                <Text style={styles.badgeTagText}>Live</Text>
              </View>
              <LinearGradient colors={['#DBEAFE', '#EFF6FF']} style={styles.featureIconBubble}>
                <Ionicons name="phone-portrait" size={26} color="#1D4ED8" />
              </LinearGradient>
              <Text style={styles.featureTitle}>Mobile{'\n'}Recharge</Text>
              <Pressable
                onPress={() => showComingSoon('Mobile Recharge')}
                style={styles.featureBtnWrap}
              >
                <LinearGradient colors={['#3B82F6', '#1D4ED8']} style={styles.featureBtn}>
                  <Text style={styles.featureBtnText}>Recharge Now →</Text>
                </LinearGradient>
              </Pressable>
            </View>

            {/* Card 2: Bill Payments */}
            <View style={styles.featureCard}>
              <LinearGradient colors={['#DCFCE7', '#ECFDF5']} style={styles.featureIconBubble}>
                <Ionicons name="receipt" size={24} color="#15803D" />
              </LinearGradient>
              <Text style={styles.featureTitle}>Bill{'\n'}Payments</Text>
              <Pressable
                onPress={() => showComingSoon('Bill Payments')}
                style={styles.featureBtnWrap}
              >
                <LinearGradient colors={['#22C55E', '#15803D']} style={styles.featureBtn}>
                  <Text style={styles.featureBtnText}>Pay Bills →</Text>
                </LinearGradient>
              </Pressable>
            </View>

            {/* Card 3: Shopping & Offers */}
            <View style={styles.featureCard}>
              <View style={styles.hotTag}>
                <Text style={styles.badgeTagText}>Hot</Text>
              </View>
              <LinearGradient colors={['#EDE9FE', '#F5F3FF']} style={styles.featureIconBubble}>
                <Ionicons name="cart" size={25} color="#6D28D9" />
              </LinearGradient>
              <Text style={styles.featureTitle}>Shopping &{'\n'}Offers</Text>
              <Pressable
                onPress={() => showComingSoon('Shopping & Offers')}
                style={styles.featureBtnWrap}
              >
                <LinearGradient colors={['#8B5CF6', '#6D28D9']} style={styles.featureBtn}>
                  <Text style={styles.featureBtnText}>Shop Now →</Text>
                </LinearGradient>
              </Pressable>
            </View>
          </View>

          {/* Row 3: Promo Banner */}
          <Pressable
            onPress={() => setActivePromoIndex((prev) => (prev + 1) % PROMO_SLIDES.length)}
            style={styles.promoOuter}
          >
            <LinearGradient
              colors={promo.colors}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.promoCard}
            >
              <View style={styles.promoLeft}>
                <Text style={styles.promoTitle}>{promo.title}</Text>
                <Text style={styles.promoHighlight}>{promo.subtitle}</Text>
                <View style={styles.promoCta}>
                  <Text style={styles.promoCtaText}>{promo.cta} →</Text>
                </View>
              </View>

              <View style={styles.promoRightArt}>
                <View style={styles.promoBagRed}>
                  <Ionicons name="gift" size={28} color="#FDE047" />
                </View>
                <View style={styles.promoBagGold}>
                  <Ionicons name="bag-handle" size={26} color="#FFFFFF" />
                </View>
              </View>
            </LinearGradient>

            <View style={styles.promoDots}>
              {PROMO_SLIDES.map((s, idx) => (
                <Pressable
                  key={s.id}
                  onPress={() => setActivePromoIndex(idx)}
                  style={[styles.dot, idx === activePromoIndex && styles.dotActive]}
                />
              ))}
            </View>
          </Pressable>

          {/* Row 4: Quick Services */}
          <View style={styles.sectionBox}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionTitleRow}>
                <Ionicons name="flash" size={17} color="#F59E0B" />
                <Text style={styles.sectionTitle}>Quick Services</Text>
              </View>
              <Pressable onPress={() => showComingSoon('All Quick Services')}>
                <Text style={styles.viewAllText}>View All →</Text>
              </Pressable>
            </View>

            <View style={styles.quickGrid}>
              {QUICK_SERVICES.map((svc) => (
                <Pressable
                  key={svc.id}
                  onPress={() => showComingSoon(svc.label)}
                  style={styles.quickItem}
                >
                  <View style={[styles.quickCircle, { backgroundColor: svc.bg }]}>
                    {svc.id === 'dth' ? (
                      <MaterialCommunityIcons name="satellite-variant" size={22} color={svc.color} />
                    ) : (
                      <Ionicons
                        name={svc.icon as keyof typeof Ionicons.glyphMap}
                        size={22}
                        color={svc.color}
                      />
                    )}
                  </View>
                  <Text style={styles.quickLabel} numberOfLines={1}>
                    {svc.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Row 5: Shop Now */}
          <View style={styles.sectionBox}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionTitleRow}>
                <Ionicons name="cart" size={17} color={ICE_THEME.colors.primary} />
                <Text style={styles.sectionTitle}>Shop Now</Text>
              </View>
              <Pressable onPress={() => showComingSoon('Store Catalog')}>
                <Text style={styles.viewAllText}>View All →</Text>
              </Pressable>
            </View>

            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.shopScroll}
            >
              {SHOP_PRODUCTS.map((item) => {
                const isFav = Boolean(favorites[item.id]);
                return (
                  <View key={item.id} style={styles.productCard}>
                    <Pressable
                      onPress={() =>
                        setFavorites((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                      }
                      style={styles.heartBtn}
                      hitSlop={8}
                    >
                      <Ionicons
                        name={isFav ? 'heart' : 'heart-outline'}
                        size={15}
                        color={isFav ? ICE_THEME.colors.red : '#94A3B8'}
                      />
                    </Pressable>

                    <View style={styles.productImgBox}>
                      <MaterialCommunityIcons name={item.icon} size={34} color={item.tint} />
                    </View>

                    <View style={styles.discountBadge}>
                      <Text style={styles.discountText}>{item.discount}</Text>
                    </View>

                    <View style={styles.productBottomRow}>
                      <View>
                        <Text style={styles.productPrice}>{item.price}</Text>
                        <Text style={styles.productMrp}>{item.mrp}</Text>
                      </View>
                      <Pressable
                        onPress={() => showComingSoon(item.name)}
                        style={styles.addProdBtn}
                      >
                        <Ionicons name="add" size={16} color="#FFFFFF" />
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          </View>

          {/* Row 6: Recent Activity (Live from PostgreSQL + Redis API) */}
          <View style={styles.sectionBox}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionTitleRow}>
                <Ionicons name="time-outline" size={17} color={ICE_THEME.colors.primary} />
                <Text style={styles.sectionTitle}>Recent Activity</Text>
              </View>
              <Pressable onPress={onRefresh}>
                <Text style={styles.viewAllText}>Refresh →</Text>
              </Pressable>
            </View>

            {recentList.length === 0 ? (
              <View style={styles.emptyActivityBox}>
                <Ionicons name="receipt-outline" size={20} color={ICE_THEME.colors.navyMuted} />
                <Text style={styles.emptyActivityText}>
                  No recent transactions yet. Pull down to refresh.
                </Text>
              </View>
            ) : (
              recentList.map((act, idx) => {
                const isRecharge = act.kind === 'recharge';
                return (
                  <Pressable
                    key={act.id}
                    onPress={() =>
                      Alert.alert(act.title, `${act.subtitle}\nAmount: ₹${act.amountFormatted}\nStatus: ${act.status}`)
                    }
                    style={[
                      styles.activityRow,
                      idx < recentList.length - 1 && styles.activityDivider,
                    ]}
                  >
                    <View
                      style={[
                        styles.activityIconCircle,
                        { backgroundColor: isRecharge ? '#DCFCE7' : '#EDE9FE' },
                      ]}
                    >
                      <Ionicons
                        name={isRecharge ? 'call' : 'receipt'}
                        size={16}
                        color={isRecharge ? '#16A34A' : '#7C3AED'}
                      />
                    </View>

                    <View style={styles.activityTextCol}>
                      <Text style={styles.activityTitle} numberOfLines={1}>
                        {act.title}
                      </Text>
                      <Text style={styles.activitySub} numberOfLines={1}>
                        {act.subtitle} • {act.status.toUpperCase()}
                      </Text>
                    </View>

                    <View style={styles.activityRight}>
                      <Text style={styles.activityAmount}>₹{act.amountFormatted}</Text>
                      <Text style={styles.activityTime}>{formatActivityTime(act.createdAt)}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color="#64748B" />
                  </Pressable>
                );
              })
            )}
          </View>
        </ScrollView>

        {/* Curved Bottom Navigation Bar matching reference */}
        <View style={styles.bottomDockShell}>
          <Pressable
            onPress={() => setActiveTab('home')}
            style={[styles.dockItem, activeTab === 'home' && styles.dockItemActive]}
          >
            <Ionicons
              name="home"
              size={20}
              color={activeTab === 'home' ? '#FFFFFF' : ICE_THEME.colors.navy}
            />
            <Text style={[styles.dockLabel, activeTab === 'home' && styles.dockLabelActive]}>
              Home
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              setActiveTab('recharge');
              showComingSoon('Mobile Recharge');
            }}
            style={styles.dockItem}
          >
            <Ionicons name="phone-portrait-outline" size={20} color={ICE_THEME.colors.navy} />
            <Text style={styles.dockLabel}>Recharge</Text>
          </Pressable>

          {/* Elevated Floating Center Action Button */}
          <Pressable
            onPress={() => showComingSoon('Quick Action Cart')}
            style={styles.centerFabWrap}
          >
            <LinearGradient
              colors={['#38BDF8', '#2563EB', '#1D4ED8']}
              style={styles.centerFab}
            >
              <Ionicons name="cart" size={24} color="#FFFFFF" />
            </LinearGradient>
          </Pressable>

          <Pressable
            onPress={() => {
              setActiveTab('bills');
              showComingSoon('Bill Payments');
            }}
            style={styles.dockItem}
          >
            <Ionicons name="receipt-outline" size={20} color={ICE_THEME.colors.navy} />
            <Text style={styles.dockLabel}>Bills</Text>
          </Pressable>

          <Pressable onPress={confirmLogout} style={styles.dockItem}>
            <Ionicons name="person-outline" size={20} color={ICE_THEME.colors.navy} />
            <Text style={styles.dockLabel}>Account</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  rootBg: { flex: 1 },
  safeArea: { flex: 1 },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  menuBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBrandWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerErsCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  headerErsText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '900',
    fontStyle: 'italic',
  },
  headerBrandTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: ICE_THEME.colors.navy,
    lineHeight: 15,
  },
  headerBrandSub: {
    fontSize: 12,
    fontWeight: '700',
    color: ICE_THEME.colors.navy,
    lineHeight: 14,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bellWrap: {
    position: 'relative',
    padding: 4,
  },
  bellBadge: {
    position: 'absolute',
    top: 0,
    right: 0,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  bellBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
  },
  avatarWrap: {
    position: 'relative',
  },
  headerAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  headerAvatarText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  onlineDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#22C55E',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  scroll: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 12,
    paddingBottom: 92,
    gap: 10,
  },
  heroSplitRow: {
    flexDirection: 'row',
    gap: 8,
  },
  heroCard: {
    flex: 1,
    borderRadius: ICE_THEME.radii.lg,
    borderWidth: 1.5,
    borderColor: ICE_THEME.colors.glassBorder,
    padding: 11,
    ...ICE_THEME.shadows.glass,
  },
  welcomeCard: {
    justifyContent: 'space-between',
  },
  welcomeTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  profileCircleOuter: {
    position: 'relative',
  },
  profileCircleInner: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  profileInitials: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  crownPin: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#F59E0B',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  welcomeNameCol: { flex: 1 },
  welcomeLabel: {
    fontSize: 10.5,
    fontWeight: '600',
    color: ICE_THEME.colors.navy,
  },
  welcomeName: {
    fontSize: 14,
    fontWeight: '800',
    color: ICE_THEME.colors.navy,
    marginTop: 1,
  },
  tierPill: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: ICE_THEME.radii.pill,
  },
  tierPillText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#78350F',
  },
  walletCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  walletInfoCol: {
    flex: 1,
    paddingRight: 4,
  },
  walletTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: ICE_THEME.colors.navy,
  },
  walletAmount: {
    fontSize: 18,
    fontWeight: '900',
    color: ICE_THEME.colors.navy,
    marginTop: 2,
    marginBottom: 7,
  },
  addMoneyWrap: {
    alignSelf: 'flex-start',
  },
  addMoneyPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: ICE_THEME.radii.pill,
  },
  addMoneyText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '800',
  },
  walletVisualBox: {
    width: 48,
    height: 48,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  wallet3D: {
    width: 44,
    height: 32,
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'flex-end',
    paddingRight: 3,
    borderWidth: 1,
    borderColor: '#93C5FD',
  },
  walletClasp: {
    width: 11,
    height: 10,
    borderRadius: 4,
    backgroundColor: '#FBBF24',
  },
  goldCoinBack: {
    position: 'absolute',
    top: 4,
    right: 8,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#F59E0B',
  },
  goldCoinFront: {
    position: 'absolute',
    top: 0,
    left: 10,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FDE047',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#F59E0B',
    zIndex: 2,
  },
  coinRupee: {
    fontSize: 10,
    fontWeight: '900',
    color: '#92400E',
  },
  featureRow: {
    flexDirection: 'row',
    gap: 8,
  },
  featureCard: {
    flex: 1,
    backgroundColor: ICE_THEME.colors.glassCard,
    borderRadius: ICE_THEME.radii.md,
    borderWidth: 1.5,
    borderColor: ICE_THEME.colors.glassBorder,
    padding: 9,
    alignItems: 'center',
    position: 'relative',
    ...ICE_THEME.shadows.glass,
  },
  liveTag: {
    position: 'absolute',
    top: 7,
    right: 7,
    backgroundColor: '#16A34A',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    zIndex: 2,
  },
  hotTag: {
    position: 'absolute',
    top: 7,
    right: 7,
    backgroundColor: '#EF4444',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 8,
    zIndex: 2,
  },
  badgeTagText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
  },
  featureIconBubble: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
    marginBottom: 6,
  },
  featureTitle: {
    fontSize: 11.5,
    fontWeight: '800',
    color: ICE_THEME.colors.navy,
    textAlign: 'center',
    lineHeight: 14,
    marginBottom: 8,
  },
  featureBtnWrap: {
    width: '100%',
  },
  featureBtn: {
    borderRadius: ICE_THEME.radii.pill,
    paddingVertical: 6,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  featureBtnText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
  },
  promoOuter: {
    alignItems: 'center',
  },
  promoCard: {
    width: '100%',
    borderRadius: ICE_THEME.radii.lg,
    padding: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.75)',
    ...ICE_THEME.shadows.glass,
  },
  promoLeft: { flex: 1 },
  promoTitle: {
    color: '#FFFFFF',
    fontSize: 15.5,
    fontWeight: '800',
  },
  promoHighlight: {
    color: '#FDE047',
    fontSize: 22,
    fontWeight: '900',
    marginTop: 2,
    marginBottom: 9,
  },
  promoCta: {
    alignSelf: 'flex-start',
    backgroundColor: '#FDE047',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: ICE_THEME.radii.pill,
  },
  promoCtaText: {
    color: '#0F172A',
    fontSize: 11.5,
    fontWeight: '800',
  },
  promoRightArt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  promoBagRed: {
    width: 48,
    height: 52,
    borderRadius: 14,
    backgroundColor: 'rgba(239,68,68,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  promoBagGold: {
    width: 46,
    height: 56,
    borderRadius: 14,
    backgroundColor: 'rgba(245,158,11,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  promoDots: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 7,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#BFDBFE',
  },
  dotActive: {
    width: 14,
    backgroundColor: '#2563EB',
  },
  sectionBox: {
    backgroundColor: ICE_THEME.colors.glassCard,
    borderRadius: ICE_THEME.radii.lg,
    borderWidth: 1.5,
    borderColor: ICE_THEME.colors.glassBorder,
    padding: 12,
    ...ICE_THEME.shadows.glass,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: ICE_THEME.colors.navy,
  },
  viewAllText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: ICE_THEME.colors.navyMuted,
  },
  quickGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 4,
  },
  quickItem: {
    flex: 1,
    alignItems: 'center',
  },
  quickCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    marginBottom: 5,
  },
  quickLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: ICE_THEME.colors.navy,
  },
  shopScroll: {
    gap: 8,
  },
  productCard: {
    width: 104,
    backgroundColor: '#F8FBFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2ECFA',
    padding: 8,
    position: 'relative',
  },
  heartBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    zIndex: 2,
  },
  productImgBox: {
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
  },
  discountBadge: {
    alignSelf: 'flex-start',
    backgroundColor: '#EF4444',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    marginBottom: 4,
  },
  discountText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  productBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  productPrice: {
    fontSize: 12.5,
    fontWeight: '900',
    color: ICE_THEME.colors.navy,
  },
  productMrp: {
    fontSize: 9.5,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
  },
  addProdBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: ICE_THEME.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyActivityBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  emptyActivityText: {
    fontSize: 12,
    color: ICE_THEME.colors.navyMuted,
    fontWeight: '600',
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    gap: 10,
  },
  activityDivider: {
    borderBottomWidth: 1,
    borderBottomColor: ICE_THEME.colors.divider,
  },
  activityIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityTextCol: {
    flex: 1,
  },
  activityTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    color: ICE_THEME.colors.navy,
  },
  activitySub: {
    fontSize: 11,
    color: ICE_THEME.colors.navyMuted,
    marginTop: 1,
  },
  activityRight: {
    alignItems: 'flex-end',
    marginRight: 2,
  },
  activityAmount: {
    fontSize: 12.5,
    fontWeight: '800',
    color: ICE_THEME.colors.navy,
  },
  activityTime: {
    fontSize: 10,
    color: ICE_THEME.colors.navyMuted,
  },
  bottomDockShell: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 8,
    height: 62,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: 6,
    ...ICE_THEME.shadows.floating,
  },
  dockItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    minWidth: 58,
  },
  dockItemActive: {
    backgroundColor: '#2563EB',
  },
  dockLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: ICE_THEME.colors.navy,
    marginTop: 2,
  },
  dockLabelActive: {
    color: '#FFFFFF',
  },
  centerFabWrap: {
    marginTop: -26,
    padding: 4,
    borderRadius: 30,
    backgroundColor: '#EFF7FF',
  },
  centerFab: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FFFFFF',
    ...ICE_THEME.shadows.floating,
  },
  userRechargeBanner: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  userRechargeTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: '#065F46',
    marginBottom: 2,
  },
  userRechargeSub: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#047857',
  },
});
