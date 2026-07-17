import { validateNativeSvgPreviewAst } from "@liaoran/shared/files/svg-preview";
import { useMemo, type ReactNode } from "react";
import { View } from "react-native";
import {
  parse,
  SvgAst,
  type JsxAST,
  type XmlAST,
} from "react-native-svg";

interface SvgFilePreviewProps {
  accessibilityLabel: string;
  fallback: ReactNode;
  xml: string;
}

function parsePreviewSvg(xml: string): JsxAST | null {
  return parse(xml, (root: XmlAST) => {
    const validation = validateNativeSvgPreviewAst(root);
    if (!validation.ok) {
      throw new Error(`SVG preview rejected: ${validation.reason}`);
    }
    return root;
  });
}

export function SvgFilePreview({
  accessibilityLabel,
  fallback,
  xml,
}: SvgFilePreviewProps) {
  const ast = useMemo(() => {
    try {
      return parsePreviewSvg(xml);
    } catch {
      return null;
    }
  }, [xml]);

  if (!ast) return fallback;

  return (
    <View className="flex-1 items-center justify-center bg-file-preview p-4">
      <SvgAst
        ast={ast}
        override={{
          accessibilityLabel,
          height: "100%",
          preserveAspectRatio: "xMidYMid meet",
          width: "100%",
        }}
      />
    </View>
  );
}
