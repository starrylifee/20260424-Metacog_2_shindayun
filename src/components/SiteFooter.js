import Link from 'next/link';

export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <p className="site-footer-copy" data-apptteul-footer="today-learning-bot">
          <a href="https://apptteul.vercel.app/" target="_blank" rel="noopener noreferrer">앱뜰</a>의 교육용 앱
        </p>
        <div className="site-footer-links">
          <Link href="/privacy" target="_blank" rel="noopener noreferrer">개인정보 처리방침</Link>
          <span className="site-footer-divider">|</span>
          <Link href="/terms" target="_blank" rel="noopener noreferrer">이용약관</Link>
          <span className="site-footer-divider">|</span>
          <Link href="/consent-sample">가정통신문 예시</Link>
        </div>
      </div>
    </footer>
  );
}
