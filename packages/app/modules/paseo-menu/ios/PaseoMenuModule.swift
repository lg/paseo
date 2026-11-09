import ExpoModulesCore

public class PaseoMenuModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PaseoMenu")

    OnCreate {
      DispatchQueue.main.async { MenuTouchShield.install() }
    }

    // Opens a menu over a view, for a picker whose trigger is its own React Native view.
    // Resolves with the chosen item's id, or nil when the menu closes without a choice.
    AsyncFunction("presentMenu") { (viewTag: Int, json: String, promise: Promise) in
      guard let anchor = self.appContext?.findView(withTag: viewTag, ofType: UIView.self) else {
        promise.resolve(nil)
        return
      }
      PaseoMenuPresenter.shared.present(json: json, over: anchor, promise: promise)
    }.runOnQueue(.main)

    View(PaseoMenuView.self) {
      Events("onSelectItem", "onMenuOpen", "onMenuClose")

      Prop("menu") { (view: PaseoMenuView, menu: String) in view.setMenu(menu) }
      Prop("trigger") { (view: PaseoMenuView, trigger: String) in view.setTrigger(trigger) }
      Prop("enabled") { (view: PaseoMenuView, enabled: Bool) in view.setEnabled(enabled) }
      Prop("buttonLabel") { (view: PaseoMenuView, label: String?) in
        view.setButtonAccessibilityLabel(label)
      }
    }
  }
}
