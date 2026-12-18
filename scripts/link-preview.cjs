const previews = {
  en: {
    lang: "en",
    locale: "en_US",
    alternate: "zh_CN",
    name: "Liaoran",
    title: "Liaoran, Get Things Done",
    description:
      "A to-do list with AI agents. Capture tasks, plan your day, and let your agents handle routine work and report back.",
    keywords: "Liaoran, to-do list, task manager, GTD, AI agents, productivity",
    alt: "Liaoran, Get Things Done. A swallow uses a pencil to check off a task.",
  },
  zh: {
    lang: "zh-CN",
    locale: "zh_CN",
    alternate: "en_US",
    name: "了然",
    title: "了然，让事情更简单",
    description:
      "带 AI 助手的待办清单。随手记下要做的事，安排好今天。把琐事交给助手，做完了它会告诉你。",
    keywords: "了然, 待办清单, 任务管理, GTD, AI 助手, 智能体",
    alt: "了然，让事情更简单。一只燕子正用铅笔在待办清单上打勾。",
  },
};

function withLinkPreview(html, language) {
  const copy = previews[language];
  const url = `https://liaoran.com/${language}/`;
  const image = `https://liaoran.com/link-preview-${language}.jpg`;
  const head = `<title>${copy.title}</title>
    <meta name="description" content="${copy.description}" />
    <meta name="keywords" content="${copy.keywords}" />
    <meta name="application-name" content="${copy.name}" />
    <link rel="canonical" href="${url}" />
    <link rel="alternate" hreflang="en" href="https://liaoran.com/en/" />
    <link rel="alternate" hreflang="zh-CN" href="https://liaoran.com/zh/" />
    <link rel="alternate" hreflang="x-default" href="https://liaoran.com/" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="${copy.name}" />
    <meta property="og:title" content="${copy.title}" />
    <meta property="og:description" content="${copy.description}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:locale" content="${copy.locale}" />
    <meta property="og:locale:alternate" content="${copy.alternate}" />
    <meta property="og:image" content="${image}" />
    <meta property="og:image:type" content="image/jpeg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="600" />
    <meta property="og:image:alt" content="${copy.alt}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:site" content="@LiaoranLabs" />
    <meta name="twitter:title" content="${copy.title}" />
    <meta name="twitter:description" content="${copy.description}" />
    <meta name="twitter:image" content="${image}" />
    <meta name="twitter:image:alt" content="${copy.alt}" />`;
  return html
    .replace('<html lang="en">', `<html lang="${copy.lang}">`)
    .replace(/<title>.*?<\/title>/, head);
}

module.exports = { withLinkPreview };
