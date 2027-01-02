import SwiftUI

/// Hire a Bot (web/HireBot.tsx, android ui/HireBot.kt): pick a template or start from scratch, edit the job,
/// and start the Bot's setup chat via POST /api/bots/brief + POST /api/tasks. `inline`: the Bot side of New chat's
/// switch (NewTaskView), which has the way out and keeps what was typed (`draft`); HireBotSheet is the sheet of its own.
struct HireBotForm: View {
    var initial: String = ""
    var inline = false
    /// What was typed here, kept by New chat while its switch is on Chat.
    @Binding var draft: String?
    let onCreated: (String) -> Void
    @EnvironmentObject var store: Store

    @State private var templates: [BotTemplate] = []
    @State private var loading = true
    @State private var selectedId = ""
    @State private var want: String
    @State private var busy = false
    @State private var error: String?
    /// Stable 8-hex-char id per draft so retries keep the same Idempotency-Key.
    @State private var draftId = String(UUID().uuidString.lowercased().prefix(8))

    init(initial: String = "", inline: Bool = false, draft: Binding<String?> = .constant(nil), onCreated: @escaping (String) -> Void) {
        self.initial = initial
        self.inline = inline
        _draft = draft
        self.onCreated = onCreated
        _want = State(initialValue: draft.wrappedValue ?? initial)
    }


    var body: some View {
        Form {
            if store.offline {
                Section { OfflineNote() }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
            }
            Section(tr("Template")) {
                if loading && templates.isEmpty {
                    ShimmerText(tr("Loading…"), font: .footnote)
                } else {
                    Picker(tr("Choose a template"), selection: $selectedId) {
                        Text(tr("Start from scratch")).tag("")
                        ForEach(templates) { t in
                            Text(tr(t.name)).tag(t.id)
                        }
                    }
                    .pickerStyle(.navigationLink)
                    if let t = templates.first(where: { $0.id == selectedId }) {
                        HStack(alignment: .top, spacing: 10) {
                            BotFaceView(face: BotGlyph.defaultFace, size: 28)
                            VStack(alignment: .leading, spacing: 3) {
                                Text(tr(t.name)).font(.subheadline.weight(.semibold))
                                Text(tr(t.tagline)).font(.caption).foregroundStyle(Palette.inkMuted)
                            }
                        }
                        .padding(.vertical, 2)
                    }
                }
            }
            Section(tr("Job")) {
                TextField(tr("What it owns, in one or two sentences"), text: $want, axis: .vertical)
                    .lineLimit(3 ... 8)
            }
            if let error {
                Section { Text(error).foregroundStyle(Palette.danger) }
            }
            // The bar holds the Chat / Bot switch then: the button ends the form.
            if inline { Section { hireButton.frame(maxWidth: .infinity) } }
        }
        .toolbar {
            if !inline { ToolbarItem(placement: .confirmationAction) { hireButton } }
        }
        .onChange(of: selectedId) { _, next in
            draftId = String(UUID().uuidString.lowercased().prefix(8))
            if let t = templates.first(where: { $0.id == next }) {
                want = tr(t.job)
            } else if next.isEmpty {
                want = initial
            }
        }
        .onChange(of: want) { _, next in
            draftId = String(UUID().uuidString.lowercased().prefix(8))
            draft = next == initial ? nil : next
        }
        .task {
            defer { loading = false }
            guard let api = store.api else { return }
            do { templates = try await api.botTemplates() }
            catch { self.error = error.localizedDescription }
        }
    }

    private var hireButton: some View {
        Button {
            hire()
        } label: {
            if busy { ShimmerMark() } else { Text(tr("Hire a Bot")).fontWeight(.semibold) }
        }
        .disabled(busy || store.offline || want.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }

    private func hire() {
        guard let api = store.api else { return }
        let trimmed = want.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do {
                let task = try await api.hireBot(id: draftId, want: trimmed, template: selectedId, bots: store.bots, company: "", unit: "")
                await store.refresh()
                onCreated(task.id)
                store.newChatMade(tr("Hired a Bot"), task.id)
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

/// Hire a Bot as a sheet of its own (the Bots page).
struct HireBotSheet: View {
    let onCreated: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            HireBotForm { id in
                dismiss()
                onCreated(id)
            }
            .navigationTitle(tr("Hire a Bot"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(tr("Cancel")) { dismiss() } }
            }
        }
    }
}
