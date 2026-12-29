import type { PurchasesPackage } from 'react-native-purchases';
import { getPackageTypes, isDevPaywallForced } from '../platform/purchases';

/**
 * DEV ONLY: stand-in plans for a wall opened from the dev menu where the store
 * has none to give (the simulator, or Metro started without the RevenueCat
 * key). Without them the one thing nobody can look at is the wall's button.
 * Never reached in a release build, and never when real plans loaded.
 */
export function devSamplePlans(): PurchasesPackage[] | null {
  if (!__DEV__ || !isDevPaywallForced()) return null;
  const types = getPackageTypes();
  const plan = (id: string, type: unknown, price: number, period: string, month: string | null, trial: boolean) =>
    ({
      identifier: id,
      packageType: type,
      product: {
        identifier: id,
        title: id,
        price,
        priceString: `$${price}`,
        pricePerMonthString: month,
        currencyCode: 'USD',
        subscriptionPeriod: period,
        introPrice: trial ? { price: 0, periodUnit: 'DAY', periodNumberOfUnits: 7, period: 'P7D' } : null,
      },
    }) as unknown as PurchasesPackage;
  return [
    plan('dev-annual', types?.ANNUAL, 59.99, 'P1Y', '$5.00', true),
    plan('dev-monthly', types?.MONTHLY, 9.99, 'P1M', null, false),
  ];
}
