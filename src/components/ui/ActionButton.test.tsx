import type { ReactElement } from "react";
import { FilterChip } from "@/components/ui/ActionButton";
import { Button } from "@/components/ui/button";

jest.mock("@expo/vector-icons/MaterialCommunityIcons", () => () => null);
jest.mock("@rn-primitives/slot", () => ({ Text: () => null }));
jest.mock("@/theme", () => ({ useTheme: () => ({ colors: {} }) }));

// FilterChip is a plain function component (no hooks), so the element it returns
// can be inspected directly. Also pass its props through Button's render function
// to prove that `role="radio"` overrides Button's default `role="button"`.
type AnyEl = ReactElement<Record<string, unknown>>;

function chipButtonProps(props: Parameters<typeof FilterChip>[0]) {
  return (FilterChip(props) as AnyEl).props;
}

function pressablePropsFromButton(buttonProps: Record<string, unknown>) {
  const render = (Button as unknown as { render: (p: Record<string, unknown>, ref: unknown) => AnyEl }).render;
  const provider = render(buttonProps, null);
  return (provider.props.children as AnyEl).props;
}

describe("FilterChip semantics", () => {
  it("keeps the default button semantics with a selected state", () => {
    const p = chipButtonProps({ label: "Peito", active: true, onPress: () => {} });
    expect(p.role).toBeUndefined();
    expect(p.accessibilityRole).toBeUndefined();
    expect(p.accessibilityState).toEqual({ selected: true });
    expect(p.accessibilityLabel).toBe("Peito");

    const pressable = pressablePropsFromButton(p);
    expect(pressable.role).toBe("button");
  });

  it("radio: announces role radio (overriding Button's role='button') with a checked state", () => {
    const on = chipButtonProps({ label: "Sim", active: true, onPress: () => {}, radio: true });
    expect(on.role).toBe("radio");
    expect(on.accessibilityRole).toBe("radio");
    expect(on.accessibilityState).toEqual({ checked: true });
    expect(pressablePropsFromButton(on).role).toBe("radio");

    const off = chipButtonProps({ label: "Não", active: false, onPress: () => {}, radio: true });
    expect(off.accessibilityState).toEqual({ checked: false });
    expect(pressablePropsFromButton(off).role).toBe("radio");
  });
});
