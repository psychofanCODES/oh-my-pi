import SwiftUI

struct LiveSubtitleBubbleView: View {
    @ObservedObject var store: WatcherStore

    var body: some View {
        let text = store.liveBubbleText.trimmingCharacters(in: .whitespacesAndNewlines)
        HStack(alignment: .top, spacing: 9) {
            Circle()
                .fill(dotColor)
                .frame(width: 8, height: 8)
                .padding(.top, 5)
            Text(text.isEmpty ? "Listening for reply…" : text)
                .font(.system(size: 13.5, weight: .medium))
                .foregroundStyle(Color.white.opacity(0.96))
                .lineLimit(4)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .animation(.easeOut(duration: 0.14), value: text)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .frame(width: 440, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(Color(red: 0.07, green: 0.08, blue: 0.11).opacity(0.92))
        )
        .overlay(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(borderColor, lineWidth: 1)
        )
    }

    private var dotColor: Color {
        switch store.colorStatus {
        case .speaking: return Color(red: 0.24, green: 0.64, blue: 1.00)
        case .paraphrasing: return Color(red: 0.52, green: 0.56, blue: 1.00)
        case .error: return Color(red: 0.96, green: 0.28, blue: 0.26)
        case .warn: return Color(red: 0.96, green: 0.74, blue: 0.12)
        case .ready: return Color(red: 0.20, green: 0.80, blue: 0.36)
        case .off: return Color(white: 0.56)
        }
    }

    private var borderColor: Color {
        if store.state?.speaking == true {
            return Color(red: 0.24, green: 0.64, blue: 1.00).opacity(0.50)
        }
        if store.state?.thinkingTransforming == true {
            return Color(red: 0.52, green: 0.56, blue: 1.00).opacity(0.45)
        }
        return Color.white.opacity(0.20)
    }
}
