export const metadata = {
  title: "온라인교무실 방문 현황",
  description: "온라인교무실 방문 카운터 표시용 페이지",
};

export default function CounterEmbedPage() {
  return (
    <main
      style={{
        width: "100%",
        height: "100vh",
        minHeight: "160px",
        overflow: "hidden",
      }}
    >
      <iframe
        src="https://notion-online-office-counter.vercel.app/"
        title="온라인교무실 방문 현황"
        style={{ width: "100%", height: "100%", border: 0, display: "block" }}
      />
    </main>
  );
}
