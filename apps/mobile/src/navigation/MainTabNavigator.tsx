import React from 'react';
import { StyleSheet, View } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import type { MainTabParamList } from './types';
import { Colors } from '../theme/tokens';
import { DashboardScreen } from '../screens/dashboard/DashboardScreen';
import { JobListScreen } from '../screens/jobs/JobListScreen';
import { CustomerListScreen } from '../screens/customers/CustomerListScreen';
import { ReportsScreen } from '../screens/dashboard/ReportsScreen';
import { SettingsScreen } from '../screens/settings/SettingsScreen';

const Tab = createBottomTabNavigator<MainTabParamList>();

// Corporate tab bar. Colours come from the design tokens (same values as before); the border and the
// active highlight are specific to the tab bar and stay here.
const TAB_COLORS = {
  active: Colors.primary, // #A88434 — gold (icons)
  inactive: Colors.textSecondary, // #5F6272
  background: Colors.surface, // #FFFFFF
  border: '#E7DFD2',
  activeBackground: 'rgba(168, 132, 52, 0.12)',
};

// Easy to tune after testing on a real phone:
//  - LABEL_SIZE: 10 is the chosen design; the design guide's minimum for Tamil text is 11-12.
//  - ACTIVE_LABEL_COLOR: gold on white is about 3.5:1; Colors.primaryDark (#8C6D2A) is about 4.8:1.
const LABEL_SIZE = 10;
const ACTIVE_LABEL_COLOR = TAB_COLORS.active;

interface TabIconProps {
  name: keyof MainTabParamList;
  color: string;
  focused: boolean;
}

function TabIcon({ name, color, focused }: TabIconProps) {
  const renderIcon = () => {
    switch (name) {
      case 'Dashboard':
        return (
          <>
            <Path d="M3 10.5 12 3l9 7.5" />
            <Path d="M5 9v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9" />
            <Path d="M9 21v-8h6v8" />
          </>
        );

      case 'Jobs':
        return (
          <>
            <Path d="M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3" />
            <Rect x={9} y={2} width={6} height={5} rx={1.5} />
            <Path d="m8 13 1.5 1.5L12 12" />
            <Path d="M14 13h3M8 18h9" />
          </>
        );

      case 'Customers':
        return (
          <>
            <Circle cx={9} cy={8} r={3} />
            <Path d="M3 21v-2a6 6 0 0 1 12 0v2" />
            <Path d="M16 5a3 3 0 0 1 0 6" />
            <Path d="M21 21v-2a6 6 0 0 0-4-5.65" />
          </>
        );

      case 'Reports':
        return (
          <>
            <Rect x={3} y={3} width={18} height={18} rx={3} />
            <Path d="M7 16v-3M12 16V8M17 16v-5" />
          </>
        );

      case 'Settings':
        return (
          <>
            <Path
              d={
                'm9.5 3-.6 2.2-1.6.9-2.2-.6-2.5 4.3 ' +
                '1.6 1.6v1.8l-1.6 1.6 2.5 4.3 2.2-.6 ' +
                '1.6.9.6 2.2h5l.6-2.2 1.6-.9 2.2.6 ' +
                '2.5-4.3-1.6-1.6v-1.8l1.6-1.6-2.5-4.3 ' +
                '-2.2.6-1.6-.9L14.5 3z'
              }
            />
            <Circle cx={12} cy={12} r={3} />
          </>
        );

      default:
        return null;
    }
  };

  return (
    <View
      accessible={false}
      style={[
        styles.iconContainer,
        focused && styles.iconContainerActive,
      ]}
    >
      <Svg
        width={23}
        height={23}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {renderIcon()}
      </Svg>
    </View>
  );
}

export function MainTabNavigator() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarShowLabel: true,
        tabBarLabelPosition: 'below-icon',
        tabBarHideOnKeyboard: true,

        tabBarActiveTintColor: ACTIVE_LABEL_COLOR,
        tabBarInactiveTintColor: TAB_COLORS.inactive,

        tabBarStyle: styles.tabBar,
        tabBarItemStyle: styles.tabBarItem,
        tabBarLabelStyle: styles.tabBarLabel,

        // The icon keeps the gold tint even if the active label colour is changed above.
        tabBarIcon: ({ color, focused }) => (
          <TabIcon
            name={route.name}
            color={focused ? TAB_COLORS.active : color}
            focused={focused}
          />
        ),
      })}
    >
      <Tab.Screen
        name="Dashboard"
        component={DashboardScreen}
        options={{
          tabBarLabel: 'முகப்பு',
          tabBarAccessibilityLabel: 'முகப்பு',
        }}
      />

      <Tab.Screen
        name="Jobs"
        component={JobListScreen}
        options={{
          tabBarLabel: 'வேலைகள்',
          tabBarAccessibilityLabel: 'வேலைகள்',
        }}
      />

      <Tab.Screen
        name="Customers"
        component={CustomerListScreen}
        options={{
          tabBarLabel: 'வாடிக்கையாளர்',
          tabBarAccessibilityLabel: 'வாடிக்கையாளர்கள்',
          tabBarItemStyle: [styles.tabBarItem, styles.tabBarItemWide],
        }}
      />

      <Tab.Screen
        name="Reports"
        component={ReportsScreen}
        options={{
          tabBarLabel: 'அறிக்கைகள்',
          tabBarAccessibilityLabel: 'அறிக்கைகள்',
        }}
      />

      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{
          tabBarLabel: 'அமைப்புகள்',
          tabBarAccessibilityLabel: 'அமைப்புகள்',
        }}
      />
    </Tab.Navigator>
  );
}

const styles = StyleSheet.create({
  tabBar: {
    backgroundColor: TAB_COLORS.background,
    borderTopColor: TAB_COLORS.border,
    borderTopWidth: 1,
    elevation: 0,
    shadowOpacity: 0,
  },

  tabBarItem: {
    paddingTop: 3,
    paddingBottom: 2,
  },

    // The Customers label is the longest; it gets more width so it is not cut to "வாடிக்கை…". Font size is unchanged.
  tabBarItemWide: {
    flex: 1.5,
  },
  
  tabBarLabel: {
    // Tamil text must use Noto Sans Tamil (design-token rule); only the 400 and 700 weights are loaded.
    fontFamily: 'NotoSansTamil_400Regular',
    fontSize: LABEL_SIZE,
    marginTop: 1,
    marginHorizontal: 0,
    includeFontPadding: false, // if Tamil marks look clipped on a device, remove this line
  },

  iconContainer: {
    width: 42,
    height: 29,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },

  iconContainerActive: {
    backgroundColor: TAB_COLORS.activeBackground,
  },
});
