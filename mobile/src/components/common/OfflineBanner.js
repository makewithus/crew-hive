/**
 * apps/mobile/src/components/common/OfflineBanner.js
 * Persistent weak-network / offline banner communicating cached data status.
 */

import React from "react";
import { View, Text, StyleSheet, TouchableOpacity } from "react-native";
import { Colors } from "../../constants/theme.js";
import { ZapIcon } from "./AvIcons.js";

export function OfflineBanner({ visible = false, message = null, onRetry = null, language = "en" }) {
  if (!visible) return null;
  const isMl = language === "ml";

  return (
    <View style={styles.banner}>
      <ZapIcon size={16} color={Colors.accent.amber} />
      <Text style={styles.text}>
        {message || (isMl ? "നിങ്ങൾ ഇപ്പോൾ ഓഫ്‌ലൈനാണ്. സേവ് ചെയ്ത വിവരങ്ങൾ കാണിക്കുന്നു." : "You are currently offline. Showing cached results.")}
      </Text>
      {typeof onRetry === "function" && (
        <TouchableOpacity onPress={onRetry} style={styles.retryBtn} hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}>
          <Text style={styles.retryText}>{isMl ? "വീണ്ടും" : "Retry"}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: "rgba(245, 158, 11, 0.15)",
    borderBottomWidth: 1,
    borderBottomColor: Colors.status.pendingBorder,
    paddingVertical: 8,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  icon: {
    fontSize: 12,
  },
  text: {
    flex: 1,
    color: Colors.status.pending,
    fontSize: 12,
    fontWeight: "600",
  },
  retryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: "rgba(245, 158, 11, 0.25)",
  },
  retryText: {
    color: Colors.accent.amber,
    fontSize: 11,
    fontWeight: "700",
  },
});

export default OfflineBanner;

