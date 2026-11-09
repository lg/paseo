import ObjectiveC
import UIKit

/// While a menu is on screen, a tap outside it only closes the menu.
///
/// UIKit closes a menu when you tap outside it, and also hands that tap to whatever is under it, so
/// closing a menu over the diff could act on a line, or close one over a button and press it. While
/// a menu's container is in the window, a touch that lands outside it goes to an empty view instead,
/// and lifting it closes every open menu.
enum MenuTouchShield {
  private static var installed = false

  static func install() {
    guard !installed else { return }
    installed = true
    let originalSelector = #selector(UIWindow.hitTest(_:with:))
    let replacementSelector = #selector(UIWindow.paseoMenuShield_hitTest(_:with:))
    guard
      let original = class_getInstanceMethod(UIWindow.self, originalSelector),
      let replacement = class_getInstanceMethod(UIWindow.self, replacementSelector)
    else { return }
    // UIWindow inherits hitTest from UIView, so it gets its own copy first. Swapping the inherited
    // one would swap it for every view.
    if class_addMethod(
      UIWindow.self, originalSelector, method_getImplementation(replacement),
      method_getTypeEncoding(replacement))
    {
      class_replaceMethod(
        UIWindow.self, replacementSelector, method_getImplementation(original),
        method_getTypeEncoding(original))
    } else {
      method_exchangeImplementations(original, replacement)
    }
  }

  /// The view that takes the touch: transparent, behind everything, and it closes the menus when
  /// the touch lifts.
  static func blocker(in window: UIWindow) -> UIView {
    if let existing = window.subviews.first(where: { $0 is MenuTouchBlockerView }) {
      return existing
    }
    let view = MenuTouchBlockerView(frame: .zero)
    window.insertSubview(view, at: 0)
    return view
  }

  /// The open menu's container, found by UIKit's class name since there is no public API for it.
  static func menuContainer(in view: UIView, depth: Int = 0) -> UIView? {
    for subview in view.subviews where !subview.isHidden && subview.alpha > 0 {
      if NSStringFromClass(type(of: subview)).contains("ContextMenuContainerView") {
        return subview
      }
      if depth < 2, let found = menuContainer(in: subview, depth: depth + 1) {
        return found
      }
    }
    return nil
  }

  static func dismissMenus(in view: UIView) {
    for interaction in view.interactions {
      (interaction as? UIContextMenuInteraction)?.dismissMenu()
    }
    for subview in view.subviews {
      dismissMenus(in: subview)
    }
  }
}

final class MenuTouchBlockerView: UIView {
  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    if let window {
      MenuTouchShield.dismissMenus(in: window)
    }
  }
}

extension UIWindow {
  @objc func paseoMenuShield_hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    // Swapped with `hitTest(_:with:)`, so this calls UIKit's own.
    let hit = paseoMenuShield_hitTest(point, with: event)
    guard event?.type == .touches, let container = MenuTouchShield.menuContainer(in: self) else {
      return hit
    }
    if let hit, hit.isDescendant(of: container) {
      return hit
    }
    NSLog(
      "PaseoMenuShield: blocked %@ under %@", hit.map { NSStringFromClass(type(of: $0)) } ?? "nil",
      NSStringFromClass(type(of: container)))
    return MenuTouchShield.blocker(in: self)
  }
}
